# Composants UI

**Base** : shadcn/ui (Radix, preset nova), `src/components/ui/`.
**Motion** : `motion` (ressorts physiques), `src/components/motion.tsx`. Tout respecte `prefers-reduced-motion`.

| Composant | Rôle | Essentiel ? |
|---|---|---|
| `Orb` | Marque vivante d'AMEERA ; respire au repos, pulse en réflexion | non (identité) |
| `StatusPill` | Statut de source ; le point respire pendant le traitement, l'étiquette rebondit au changement | oui |
| `Stagger` / `StaggerItem` | Listes en cascade, réordonnancement à ressort | oui |
| `Magnetic` | Bouton légèrement attiré par le curseur | non |
| `Pressable` | Écrasement au clic, soulèvement au survol | non |
| `EmptyState` | État vide avec icône flottante | oui |
| `KineticField` | Bulles de connaissance en collision élastique ; le curseur les pousse, le clic fait une onde de choc | non (décor) |
| Nav `layoutId` pill | Pastille de navigation qui glisse d'un espace à l'autre | oui |

## 21st.dev

Le registre 21st.dev exige une connexion (`{"error":"Authentication required"}` sur `https://21st.dev/r/<auteur>/<composant>`),
donc les composants ci-dessus sont écrits localement dans le même esprit. Candidats repérés pour S6 (chat) et S8 (skills),
à installer une fois connecté avec `pnpm dlx shadcn@latest add "https://21st.dev/r/<auteur>/<composant>"` :

| Besoin | Composant 21st.dev |
|---|---|
| Saisie chat | `aadixc0de/rich-prompt-input`, `aadixc0de/send-button` |
| Streaming | `aadixc0de/streaming-caret`, `edwinvakayil/shimmer-text`, `edwinvakayil/thinking-indicator` |
| Citations | `aadixc0de/retrieved-chunks`, `dhxwhy/cited-answer-chat-input` |
| Réponse IA | `educalvolpz/ai-response` |
| États vides | `aadixc0de/empty-state` |

Lis le code d'un composant avant de l'ajouter (il arrive dans `src/components/`, c'est du code tiers).
