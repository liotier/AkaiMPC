# 20 - Cadences and the tonic reference

| | |
|---|---|
| Status | implemented |
| Type | defect |
| Size | S |
| Depends on | 02 (the numeral convention) |
| Blocks | nothing |

## 1. Problem

Two rules of theory lived in `app.js`, read numerals as text, and were wrong. The audit reads the modules, not `app.js`,
so nothing noticed. Measured at `48eae98` over the 184 template entries, 152 distinct values.

**The cadence on a card.** `detectCadence()` upper-cased both numerals, then took any penultimate numeral containing a V
for a dominant:

- 31 values were labelled "Authentic (V→I)", 22 of them wrongly: IV → I is plagal, ♭VII → I and iv → I are what the
  app's own tooltip calls the backdoor, V → i is the minor authentic cadence, and v → i, ♭VII → i or ♭VI → I are none of
  the seven;
- the tests for the backdoor, minor authentic and Picardy cadences could not be reached: an earlier test caught what they
  look for, or they compared an upper-cased numeral with a lower-case one;
- minor v counted as V: iv → v was a half cadence;
- Scale Mode showed the cadence of the progression selected in the other mode.

**The pad that the tints are measured from.** "The first pad whose numeral starts with an I and contains no V" is also
true of ii, iii and It+6. In 21 of the 184 entries the tints gave the distance from the ii or the iii.

## 2. Decisions

- **D1.** `detectCadence()` moves to `modules/musicTheory.js` and reads the chords that `parseProgression()` returns:
  degree, accidental, and minor or major third.

  | Ending | Cadence |
  |---|---|
  | V → I | authentic |
  | V → i | authentic minor |
  | IV → I, IV → i, iv → i | plagal |
  | ♭VII → I, iv → I | backdoor, as the tooltip defines it |
  | V → vi | deceptive |
  | any → V | half |
  | V, IV or iv → I in a minor template | Picardy third |
  | anything else | none |

- **D2.** Extensions do not matter: V7 → IM7 is authentic, IV7 → I7 plagal. The third does: v → i and iv → v have no
  leading tone and get no label.
- **D3.** Endings close to one of the seven get none, rather than a label whose numerals contradict them: ♭II7 → I (tritone
  substitution), ♭VII → i, V → ♭VI (the deceptive cadence of a minor key). Naming them would take new texts in six
  languages; out of scope.
- **D4.** `tonicPad()` in `modules/generation.js` returns the first pad, in pad order, whose numeral is I or i with any
  extension, or pad 1 when the grid has none. V7/iv sounds I7 but is a dominant, and does not count. Ouarpeggiator, which
  copies the file, colours its pads from the same function.

## 3. Verification

- Check W of `tools/audit-theory.mjs`: a table of endings, those of the catalogue and those D3 leaves out.
- Check X: in every variant of every template and key, the pad `tonicPad()` returns is the first whose root is the tonic
  and which is not an applied chord, read from the pads' degrees rather than from their numerals.
- The snapshot and the pack do not change: neither rule affects what is generated.

After the change, of the 152 values: 34 half, 10 authentic, 6 backdoor, 5 plagal, 2 authentic minor, 1 deceptive, 94 none.
The tenth authentic one is ii7—V7—IM7, which had no label. 8 of the 184 entries have a variant without a tonic, whose
pad 1 stays the reference.
