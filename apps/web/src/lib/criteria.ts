import { parseDocument } from "yaml";

export const MAX_CRITERIA_BODY_LENGTH = 50_000;

export type CriteriaDirection = "lower" | "higher";

export type CriteriaAttribute = {
  name: string;
  direction: CriteriaDirection;
};

export type CriteriaDimension = {
  weight: number;
  attributes: CriteriaAttribute[];
};

export type CriteriaHardConstraint = {
  attribute: string;
  rule: string;
};

export type CriteriaProfile = Record<string, number>;

export type ParsedCriteria = {
  category: string;
  unknown_penalty: number;
  hard_constraints: CriteriaHardConstraint[];
  dimensions: Record<string, CriteriaDimension>;
  profiles: Record<string, CriteriaProfile>;
};

export type CriteriaParseResult =
  | { ok: true; parsed: ParsedCriteria; prose: string }
  | { ok: false; errors: string[] };

const IDENTIFIER = /^[a-z][a-z0-9_]*$/;

const isRecord = (value: unknown): value is Record<string, unknown> =>
  typeof value === "object" && value !== null && !Array.isArray(value);

const isFiniteNumber = (value: unknown): value is number =>
  typeof value === "number" && Number.isFinite(value);

const YAML_ERRORS: Record<string, string> = {
  DUPLICATE_KEY: "clé en double (chaque clé doit être unique)",
  BAD_INDENT: "indentation invalide",
  TAB_AS_INDENT: "les tabulations ne sont pas autorisées pour l'indentation",
  MISSING_CHAR: "caractère manquant (vérifie les guillemets, crochets et accolades)",
  MULTILINE_IMPLICIT_KEY: "clé implicite sur plusieurs lignes",
};

function yamlErrorMessage(error: unknown): string {
  const e = error as {
    code?: string;
    message?: string;
    linePos?: [{ line: number; col: number }, unknown];
  };
  const line = e?.linePos?.[0]?.line;
  const where = line ? `ligne ${line} du bloc YAML` : "bloc YAML";
  const firstLine = (e?.message ?? "syntaxe invalide")
    .split("\n")[0]
    .replace(/ at line \d+, column \d+:?$/, "")
    .replace(/:$/, "")
    .trim();
  const detail = (e?.code && YAML_ERRORS[e.code]) || firstLine || "syntaxe invalide";
  return `Erreur de syntaxe YAML (${where}) : ${detail}.`;
}

type SplitResult = { ok: true; yaml: string; prose: string } | { ok: false; error: string };

function splitDocument(body: string): SplitResult {
  const lines = body.replace(/^\uFEFF/, "").replace(/\r\n?/g, "\n").split("\n");
  if ((lines[0] ?? "").trim() !== "---") {
    return { ok: false, error: "Le document doit commencer par une ligne --- pour ouvrir le bloc YAML." };
  }
  let closing = -1;
  for (let i = 1; i < lines.length; i++) {
    if (lines[i].trim() === "---") {
      closing = i;
      break;
    }
  }
  if (closing === -1) {
    return { ok: false, error: "Bloc YAML non fermé : ajoute une ligne --- pour le terminer." };
  }
  return {
    ok: true,
    yaml: lines.slice(1, closing).join("\n"),
    prose: lines.slice(closing + 1).join("\n"),
  };
}

/**
 * Parse and validate a criteria document: YAML frontmatter between two `---` lines,
 * followed by optional Markdown prose. YAML drives scoring; prose guides the model.
 */
export function parseCriteriaDocument(body: string): CriteriaParseResult {
  if (typeof body !== "string") {
    return { ok: false, errors: ["Le document doit être une chaîne de caractères."] };
  }

  const split = splitDocument(body);
  if (!split.ok) return { ok: false, errors: [split.error] };

  let doc;
  try {
    doc = parseDocument(split.yaml, { prettyErrors: true });
  } catch (e) {
    return { ok: false, errors: [yamlErrorMessage(e)] };
  }

  if (doc.errors.length > 0) {
    return { ok: false, errors: doc.errors.map(yamlErrorMessage) };
  }
  if (doc.contents === null) {
    return { ok: false, errors: ["Le bloc YAML est vide."] };
  }

  let raw: unknown;
  try {
    raw = doc.toJS();
  } catch (e) {
    return {
      ok: false,
      errors: [`Impossible d'interpréter le bloc YAML : ${e instanceof Error ? e.message : "erreur inconnue"}.`],
    };
  }
  if (!isRecord(raw)) {
    return { ok: false, errors: ["Le bloc YAML doit être un objet (paires clé: valeur)."] };
  }

  const errors: string[] = [];

  // category
  let category = "";
  if (typeof raw.category !== "string" || raw.category.trim() === "") {
    errors.push("category doit être une chaîne non vide.");
  } else {
    category = raw.category.trim();
  }

  // unknown_penalty
  let unknownPenalty = 0;
  if (!isFiniteNumber(raw.unknown_penalty) || raw.unknown_penalty < 0 || raw.unknown_penalty > 1) {
    errors.push("unknown_penalty doit être un nombre entre 0 et 1.");
  } else {
    unknownPenalty = raw.unknown_penalty;
  }

  // hard_constraints (optional)
  const hardConstraints: CriteriaHardConstraint[] = [];
  if (raw.hard_constraints !== undefined) {
    if (!Array.isArray(raw.hard_constraints)) {
      errors.push("hard_constraints doit être une liste.");
    } else {
      raw.hard_constraints.forEach((item, i) => {
        const path = `hard_constraints[${i}]`;
        if (!isRecord(item)) {
          errors.push(`${path} doit être un objet avec attribute et rule.`);
          return;
        }
        const attrRaw = item.attribute;
        let attribute = "";
        let attrOk = false;
        if (typeof attrRaw !== "string" || attrRaw.trim() === "") {
          errors.push(`${path}.attribute doit être une chaîne non vide.`);
        } else if (!IDENTIFIER.test(attrRaw.trim())) {
          errors.push(`${path}.attribute doit être un identifiant en minuscules (a-z, 0-9, _).`);
        } else {
          attribute = attrRaw.trim();
          attrOk = true;
        }
        const ruleRaw = item.rule;
        let rule = "";
        let ruleOk = false;
        if (typeof ruleRaw !== "string" || ruleRaw.trim() === "") {
          errors.push(`${path}.rule doit être une chaîne non vide.`);
        } else {
          rule = ruleRaw.trim();
          ruleOk = true;
        }
        if (attrOk && ruleOk) hardConstraints.push({ attribute, rule });
      });
    }
  }

  // dimensions
  const dimensions: Record<string, CriteriaDimension> = {};
  const dimensionNames = new Set<string>();
  const dimsRaw = raw.dimensions;
  if (!isRecord(dimsRaw)) {
    errors.push("dimensions est requis et doit être un objet non vide.");
  } else if (Object.keys(dimsRaw).length === 0) {
    errors.push("dimensions doit contenir au moins une dimension.");
  } else {
    for (const [dimName, dimRaw] of Object.entries(dimsRaw)) {
      if (dimName.trim() === "") {
        errors.push("Le nom d'une dimension ne peut pas être vide.");
        continue;
      }
      dimensionNames.add(dimName);
      const path = `dimensions.${dimName}`;
      if (!isRecord(dimRaw)) {
        errors.push(`${path} doit être un objet avec weight et attributes.`);
        continue;
      }

      const weightRaw = dimRaw.weight;
      let weightOk = false;
      if (!isFiniteNumber(weightRaw) || weightRaw <= 0) {
        errors.push(`${path}.weight doit être un nombre > 0.`);
      } else {
        weightOk = true;
      }

      const attrsRaw = dimRaw.attributes;
      const attributes: CriteriaAttribute[] = [];
      let attrsOk = true;
      if (!Array.isArray(attrsRaw) || attrsRaw.length === 0) {
        errors.push(`${path}.attributes doit être une liste non vide.`);
        attrsOk = false;
      } else {
        attrsRaw.forEach((attrRaw, i) => {
          const apath = `${path}.attributes[${i}]`;
          if (!isRecord(attrRaw)) {
            errors.push(`${apath} doit être un objet avec name et direction.`);
            attrsOk = false;
            return;
          }

          const nameRaw = attrRaw.name;
          let name = "";
          let nameOk = false;
          if (typeof nameRaw !== "string" || nameRaw.trim() === "") {
            errors.push(`${apath}.name doit être une chaîne non vide.`);
          } else if (!IDENTIFIER.test(nameRaw.trim())) {
            errors.push(`${apath}.name doit être un identifiant en minuscules (a-z, 0-9, _).`);
          } else {
            name = nameRaw.trim();
            nameOk = true;
          }

          const dirRaw = attrRaw.direction;
          let direction: CriteriaDirection | null = null;
          if (dirRaw === "lower" || dirRaw === "higher") {
            direction = dirRaw;
          } else {
            errors.push(`${apath}.direction doit être "lower" ou "higher".`);
          }

          if (nameOk && direction) {
            attributes.push({ name, direction });
          } else {
            attrsOk = false;
          }
        });
      }

      if (weightOk && attrsOk && isFiniteNumber(weightRaw)) {
        dimensions[dimName] = { weight: weightRaw, attributes };
      }
    }
  }

  // profiles
  const profiles: Record<string, CriteriaProfile> = {};
  const profsRaw = raw.profiles;
  if (!isRecord(profsRaw)) {
    errors.push("profiles est requis et doit être un objet non vide.");
  } else if (Object.keys(profsRaw).length === 0) {
    errors.push("profiles doit contenir au moins un profil.");
  } else {
    const available = [...dimensionNames].join(", ");
    for (const [profileName, profRaw] of Object.entries(profsRaw)) {
      if (profileName.trim() === "") {
        errors.push("Le nom d'un profil ne peut pas être vide.");
        continue;
      }
      const path = `profiles.${profileName}`;
      if (!isRecord(profRaw)) {
        errors.push(`${path} doit être un objet (dimension: poids ≥ 0).`);
        continue;
      }

      const weights: CriteriaProfile = {};
      let profileOk = true;
      let positive = false;
      for (const [dimName, weightRaw] of Object.entries(profRaw)) {
        if (!dimensionNames.has(dimName)) {
          errors.push(`${path}.${dimName} : dimension inconnue${available ? ` (dimensions disponibles : ${available})` : ""}.`);
          profileOk = false;
          continue;
        }
        if (!isFiniteNumber(weightRaw) || weightRaw < 0) {
          errors.push(`${path}.${dimName} doit être un nombre ≥ 0.`);
          profileOk = false;
          continue;
        }
        weights[dimName] = weightRaw;
        if (weightRaw > 0) positive = true;
      }
      if (!positive) {
        errors.push(`${path} doit pondérer au moins une dimension avec un nombre > 0.`);
        profileOk = false;
      }
      if (profileOk) profiles[profileName] = weights;
    }
  }

  if (errors.length > 0) return { ok: false, errors };

  return {
    ok: true,
    parsed: {
      category,
      unknown_penalty: unknownPenalty,
      hard_constraints: hardConstraints,
      dimensions,
      profiles,
    },
    prose: split.prose,
  };
}
