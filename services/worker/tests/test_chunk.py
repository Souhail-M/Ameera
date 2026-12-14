import embed
from embed import CHUNK_CHARS, MAX_CHUNKS, OVERLAP, chunk

MAX_LEN = CHUNK_CHARS + OVERLAP + 2  # carried overlap + "\n\n" + one packed piece


def _paras(n: int, size: int = 500) -> str:
    # unique words so overlap/ordering can be asserted
    return "\n\n".join(" ".join(f"p{i}w{j}" for j in range(size // 6)) for i in range(n))


def test_empty_and_whitespace():
    assert chunk("") == []
    assert chunk("  \n\n \t ") == []


def test_short_text_is_single_chunk():
    assert chunk("  court  ") == ["court"]


def test_short_multi_paragraph_packed_together():
    assert chunk("a\n\nb\n  \nc") == ["a\n\nb\n\nc"]


def test_long_multi_paragraph_splits_within_bounds_and_keeps_order():
    text = _paras(20)
    cs = chunk(text)
    assert 2 < len(cs) <= 20
    assert all(0 < len(c) <= MAX_LEN for c in cs)
    assert cs[0].startswith("p0w0")
    # every word survives (overlap may duplicate, never lose)
    assert set(text.split()) <= set(" ".join(cs).split())


def test_overlap_carries_tail_of_previous_chunk_on_word_boundary():
    cs = chunk(_paras(20))
    for prev, nxt in zip(cs, cs[1:]):
        head = nxt.split("\n\n")[0]
        assert 0 < len(head) <= OVERLAP
        assert prev.endswith(head)
        assert head.startswith("p")  # not cut mid-word


def test_oversized_paragraph_without_spaces_is_hard_cut():
    cs = chunk("x" * 5000)
    assert len(cs) == 4
    assert all(len(c) <= MAX_LEN for c in cs)


def test_oversized_paragraph_cut_on_sentence_end():
    sentence = "Une phrase de test assez longue pour remplir. "
    cs = chunk(sentence * 100)  # ~4600 chars, single paragraph
    assert len(cs) >= 3
    assert all(len(c) <= MAX_LEN for c in cs)
    assert cs[0].endswith(".")


def test_max_chunks_cap():
    text = "\n\n".join("y" * 1500 for _ in range(MAX_CHUNKS * 3))
    cs = chunk(text)
    assert len(cs) == MAX_CHUNKS
    assert len(embed.chunk("z" * (CHUNK_CHARS * MAX_CHUNKS * 2))) == MAX_CHUNKS


def test_deterministic():
    text = _paras(15)
    assert chunk(text) == chunk(text)
