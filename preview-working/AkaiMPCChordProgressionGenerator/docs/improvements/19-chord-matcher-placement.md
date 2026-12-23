# 19 - Every Chord Matcher chord on the grid

| | |
|---|---|
| Status | implemented; revised on 2026-12-17 (§7, last note) |
| Type | defect |
| Size | M |
| Depends on | 05 (pads compared by sound), 15 (Scale Mode without repeated sounds), 18 (`degreeSemitones()`) |
| Origin | [liotier/Ouarpeggiator](https://github.com/liotier/Ouarpeggiator), which copies `modules/generation.js` and the Chord Matcher with it; specified with its implementation, after testing the matcher there |

## 1. Problem

The Chord Matcher takes the chords heard in a sample and suggests the keys and modes that hold them all. Once the user
generates, the grid should play those chords and highlight them: a pad carries `isChordMatcherChord`, which the page
styles `.chord-matcher-chord`. Mostly, it did not.

Measured at `00a81bc`, in C, over every template and style with each of the 168 chords the matcher offers (12 roots ×
14 qualities), one at a time: 184 × 6 × 168 = 185 472 grids.

| Entered chord | Grids | Flagged on a pad that sounds it |
|---|---|---|
| Root on the major scale (C D E F G A B) | 108 192 | 62 780 (58.0 %) |
| Chromatic root (C♯ E♭ F♯ A♭ B♭) | 77 280 | 0 |
| **All** | **185 472** | **62 780 (33.8 %)** |

And in the same grids:

- in 4 154 the progression itself plays the chord entered, and its pad is not flagged;
- in the Jazz style, 2 072 flags sit on a pad that is not the chord entered: Em entered, Em7 flagged;
- 93 grids hold two pads that sound alike outside the progression; without entered chords, none does.

Several chords at once fare worse. Of 1 500 random sets of 2 to 6 chords that C major holds, 348 (23.2 %) reach the grid
whole, 3 455 of their 5 933 chords; of 4 000 sets of 2 to 8 chords of any root, in random keys, 113.

Scale Mode, over the 34 scales in C: of the 849 (scale, chord) pairs in which the scale holds the chord, 437 (51.5 %) are
flagged, those the grid happened to contain. Of 3 000 random sets of 1 to 8 chords that a scale holds, 507 are complete;
5 090 of their 12 119 chords are missing.

**Causes**, all in `modules/generation.js`:

1. `generateVariant()` looked for an entered chord's root on the major scale and, when it was not there, skipped the
   chord with a console warning: "Chord Matcher chord G#aug not found in C Major". The palette is not tied to the major
   scale: it already offers ♭II, ♭III, ♭VI and ♭VII.
2. An entered chord joined the palette like any other. Sorted by the template's priorities, then by spice, it reached
   rows 1 to 3 only if few chords outranked it; row 4, chosen by `selectDynamicRow4Chords()`, ignored it; and a
   template's `paletteFilter` removed it when its type was not listed.
3. `addChord()` refuses a chord the progression already plays, rightly, but the progression's pads were never flagged,
   so such a chord was on the grid without its highlight. The stylesheet's purple rule for a pad that is both,
   `.chord-pad.progression-chord.chord-matcher-chord`, could never apply.
4. The Jazz style turns the triads from pad 5 onwards into sevenths, after the flag was set: the flag stayed on a chord
   that was no longer the one entered.
5. `generateScaleExploration()` flagged, but never placed a chord.
6. `matchesChordRequirement()` compared root and type, so an entered C6 went unrecognised on the Am7 pad that sounds
   its four notes.

## 2. Decisions

| # | Decision | Rationale |
|---|---|---|
| D1 | **A chord is on the grid when a pad sounds its notes**, whatever the pad's name: C6 is found on Am7, F6 on Dm7. `matchesChordRequirement()` compares pitch-class sets. A pad's sound is its root and type, not its voicing, which the Pedal style extends. | Spec 05 made sound a pad's identity: two pads with the same notes are a duplicate. Placing C6 beside Am7 would bring duplicates back. For the matcher's purpose, the notes of a sample, the sound is what matters. |
| D2 | **Progression Palette Mode places every chord entered, whatever its root.** A chromatic root takes the numeral the catalogue gives it, ♭II, ♭III, ♯IV, ♭VI or ♭VII, and spice 3. | The palette already borrows. The matcher may suggest a key whose major scale lacks a chord (C, through C minor, for E♭), and template mode always builds on the major scale. |
| D3 | **Order**: the progression first, played exactly as without entered chords; then the entered chords, in the order entered; then the rest of the palette. A chord the progression plays, as the style plays it, is not repeated: its progression pad is flagged, and shows purple. A chord the progression only writes, the Fm whose pad the Jazz style plays as Fm7, gets its own pad. | The progression is the template as the chosen style plays it; entering a chord must not change it. The user asked for these chords; the genre's priorities rank the rest. Entry order lets the user decide which chords win when room is short. |
| D4 | **Room**: the pads of rows 1 to 3 that the progression leaves, then row 4, which takes up to four entered chords that rows 1 to 3 had no room for. Row 4's own choice fills what is left, knowing they are there, so it does not repeat them. Entries beyond the room are not placed. | Every template leaves at least 8 pads beside its progression (130 leave 12), so up to eight chords always fit. The matcher accepts 16: on the tightest template, the first eight placed are the first eight entered. |
| D5 | **An entered chord keeps its quality and passes the filter.** The Jazz style does not upgrade an entered chord's own pad, nor upgrades another palette pad into its sound (ii into ii7, when F6 is entered). It plays the progression as it would anyway (D3). `paletteFilter` does not remove an entered chord. | The upgrade and the filter are the style's and the genre's choices; the entered chord is the user's, and so is the progression. |
| D6 | **Scale Mode places only the chords the scale holds**: root on a degree, every note in the scale. Each takes a colour pad first, the last one first; else the seventh of its own degree; else any seventh, the last one first. The triads on the degrees, pads 1 to 8, are never replaced, nor is a pad that already sounds an entered chord. | Scale Mode shows a scale's chords; a chord outside the scale would contradict it, and the matcher's suggestions already name the scales that hold the chords. The colour pads are the grid's least essential pads, the degree triads its spine. |
| D7 | **Nothing changes without entered chords**: audit, snapshot and pack identical. | The defect is the matcher's alone. |

## 3. Specification, as implemented

`modules/generation.js`:

- `CHROMATIC_DEGREES`, not exported: the degree, `{ step, alteration }`, of each pitch class above the tonic, the five
  chromatic ones spelled as D2 says.
- `requiredChord(requirement, keyOffset)`, exported: an entered chord as the grid would build it, `{ root, chordType,
  sound }`, its root in semitones above the tonic; `null` for an unknown note or quality.
- `matchesChordRequirement()` compares sounds (D1).
- `generateScaleExploration()`: a fourth step after the three of spec 15 places the chords the scale holds but the grid
  lacks (D6).
- `generateVariant()`:
  - with entered chords, it first generates the same variant without them, and takes the progression's pads from it
    (D3). The Jazz style's sevenths depend on every numeral the palette holds, which the entered chords change, so the
    progression as played is generated rather than predicted. This costs a second generation, only when chords are
    entered;
  - every entered chord that the progression as played does not sound, and that no earlier entry sounds, joins the
    palette before the palette's own chords (D2). It is numbered by `scaleModeNumeral()` and built on its own root
    (`rootOverride`); `addChord()` neither filters it (D5) nor checks it against the progression's written chords. The
    console warning is gone;
  - the palette sort puts entered chords first, in the order entered (D3);
  - rows 1 to 3: the progression's pads are those of the variant without entered chords, flagged when they sound one.
    Repeated chords are collapsed between progression pads only, so an entered Fm after a written iv stays. Another pad
    that sounds an entered chord is flagged and not upgraded by the Jazz style, which also refuses to upgrade a palette
    pad into an entered chord's sound (D5);
  - row 4: the entered chords still waiting come first, as voiced with the palette; `selectDynamicRow4Chords()` counts
    them among the existing chords and fills the rest (D4). The Pedal style's pedal goes under the pads row 4 chose; the
    waiting chords already have it.

`tools/audit-theory.mjs`, check V, in C (check U makes every other key C transposed):

- each template and style with each of the 14 qualities once, on a root that moves with the template so that the 168
  chords are all exercised over the catalogue; then with four chords at once, for which row 4 alone has room; then
  with up to four of the progression's own chords as the style plays them, and up to four as they are written (as
  Classic plays them), those the style plays otherwise first;
- each scale with every chord it holds, one at a time, then eight of them at once;
- every grid must flag every chord entered, on a pad that sounds it; flag no pad that sounds none; and hold no two pads
  that sound alike outside the progression. In Progression Palette Mode, the progression's pads must be those of the
  grid without entered chords: names, numerals and notes. In Scale Mode, the degree triads must stay.

19 651 grids; the audit's run time goes from about 6 to about 16 seconds, 5 of them for the second generation of D3.

## 4. i18n

None. Spelling follows the key, as spec 13 has it: a G♯aug entered in C shows as A♭aug [♭VI+].

## 5. Acceptance

1. Check V passes. Run against `00a81bc`'s `generation.js`, given `requiredChord()` for the audit's import, it reports
   21 576 chords not on the grid, 209 pads flagged with a chord they do not sound, 8 pads that sound like another, and 5
   grids whose progression the entered chords change. Against `834dab9`, the first implementation, it reports the 7
   grids of §7's last note.
2. Snapshot and pack unchanged (D7): the snapshot check passes, and both zip files hash the same before and after.
3. The full protocol (README §5) passes.

## 6. Out of scope

- The suggestions themselves, `compatibleKeysAndModes()`: unchanged.
- The voice-leading tints (`vl-*`), which colour every pad once one is selected, override the background of flagged
  pads; their border stays. Seen, not changed.

## 7. Implementation notes

Measured with the method of §1, on the implementation:

| Measure | `00a81bc` | Implemented |
|---|---|---|
| Single chords in Progression Palette Mode, in C (185 472 grids): flagged on a pad that sounds them | 62 780 (33.8 %) | 185 472 (100 %) |
| Flags on a pad that is not the chord entered | 2 072 | 0 |
| Grids with two pads that sound alike outside the progression | 93 | 0 |
| Sets of 2 to 6 chords that C major holds (1 500): whole on the grid | 348 | 1 500 |
| Sets of 2 to 8 chords, any root, random keys (4 000): whole on the grid | 113 | 4 000 |
| Scale Mode, a chord the scale holds (849 pairs): flagged | 437 | 849 |
| Scale Mode, sets of 1 to 8 chords a scale holds (3 000): whole on the grid | 507 | 3 000 |
| Grids with entered chords in a random key, against C's transposed (1 500 of each mode) | | 0 differ |
| Single chords, all styles, in C (185 472 grids): progression not as without entered chords | 9, all Jazz | 0 |

- **The Jazz duplicates.** A first implementation left 241 grids with two pads alike: the Jazz style turned ii into ii7
  after IV6 had been placed for an entered F6, two pads with the notes D F A C. Upgrades into an entered chord's sound
  are now refused (D5).
- **Scale Mode's colour pads.** A first implementation treated as free every pad it had not filled itself, so an entered
  D♯sus2 in F Kafi replaced the Fsus4 that step 3 had placed and that had also been entered. A pad that sounds an entered
  chord is now kept (D6).
- **An example**, on the page: C, Pop/Rock "Axis of Awesome", `I—V—vi—IV`, with Am, G, E7, Bdim, F6 and G♯aug entered.
  `00a81bc` flags no pad in any of the six variants, and warns about G♯aug three times. Now each variant flags six:
  G and Am in the progression, purple; E7, Bdim, F6 and A♭aug in row 2. Classic and Jazz come out identical and are
  shown once as "Classic+Jazz": row 2 holds four entered chords, which Jazz leaves alone, and row 3's Dm would become
  Dm7, which sounds the F6 entered. In Scale Mode, C major, the matcher flags G, Am, Bdim, and Dm7 for F6; E7 and
  G♯aug are not placed, C major holding no G♯.
- **Protocol**: audit (checks A to V), translations, snapshot and pack pass; the pack's two zip files are byte-identical
  to `00a81bc`'s.
- **Revision, 2026-12-17: the progression as played.** The first implementation, `834dab9`, kept "an entered chord keeps
  its quality" for progression pads too, and let an entered chord's own pad block the Jazz upgrade of the progression
  chord it duplicated. Entering a chord could therefore change how the Jazz style played the progression: in 9 of the
  30 912 Jazz grids in C (184 templates × 168 chords), over 3 templates. In Pop/Rock "Hotel California",
  `i—V—♭VII—IV—♭VI—♭III—iv—V`, which Jazz plays with Fm7 on pad 7:
  - Fm entered kept pad 7 as Fm, flagged, because an upgraded pad 7 would have left the Fm entered nowhere: the palette,
    built before the styles act, saw it in the progression (3 grids over the catalogue);
  - Fm7 entered, or G♯6 which sounds it, took its own pad, and pad 7 stayed Fm so as not to repeat it (6 grids).

  `00a81bc` changed the progression in 9 grids as well, by other routes; in 4 of them the entered chord was not flagged,
  and in 2 of those 4 no pad sounded it. Now pad 7 is Fm7 in both cases, as without entered chords: Fm gets its own pad; Fm7 is flagged on
  pad 7 and needs none, so the rest of the grid is the grid without entered chords. Measured: 0 of 185 472 grids, in
  every style, have a progression other than without entered chords. Check V now asserts it; against `834dab9` it
  reports 7 grids.
