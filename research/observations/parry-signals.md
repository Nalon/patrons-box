# Parry signals in retained recordings

The tracker measures the hero debuff window. A successful hero melee block can occur without opening that window. Rebuttal damage identifies both heroes in two such cases.

| Recording | Match clock | Tick | Defender → attacker | Evidence |
| --- | ---: | ---: | --- | --- |
| `157041380_1588099180` | 27:46.406 | 117399 | Player 9 → 10 | 230 Rebuttal damage, Rebuttal buff, defender success state and melee success particle. Player 10's Unstoppable modifier `1498053307` (serial `26998`) ran from tick 117192 through its removal at 117544. |
| `155639809-demo` | 20:47.344 | 82604 | Player 4 → 14 | 260 Rebuttal damage, Rebuttal buff, defender success state and melee success particle. Player 14 (Abrams) cast Tier 3 Seismic Impact 349 ticks earlier and still had its modifier `446909654` (serial `20001`). The Parry notify eight ticks later was a separate parry by player 6 against player 13. |
| `156166580-demo` | 26:47.547 | 108457 | Player 12 → unknown | Defender success state and melee success particle. No matching attacker modifier or Rebuttal hit. |

The first two rows have neither the matching Parry `AbilityNotify` nor the parried modifier. The 106 same-tick modifier and notification pairs in the local extracts verify agreement on debuff applications. They include two pairs from a second extraction of the same broadcast. The first row accords with [the documented Unstoppable interaction](https://deadlock.wiki/Parry).

Abrams had no recorded Unstoppable purchase or cast. His Seismic Impact modifier ran from 20:41.891 to 20:49.578. The ult's Tier 3 Unstoppable effect is the likely explanation for the missing parry debuff. [Abrams ability history](https://deadlock.wiki/Abrams/Update_history)

## What each signal contains

| Signal | Observation |
| --- | --- |
| Raw `ActiveModifiers` | Subclass `2538815426` with Parry as its source also appears on `CNPC_Trooper` and `CNPC_TrooperNeutral`. Guardian (`CNPC_TrooperBoss`) parries carry `41728180` and `3102451375` on the same unit. The standard `modifiers` feed keeps hero pawns only. |
| `CCitadel_Ability_MeleeParry` | A new positive success end time with `m_bAttackParried` set identifies the defender. This can precede the corresponding hero debuff by 9–14 ticks. In `157218362-demo` the probe received no updates for the ability class, although all six hero debuffs had a matching notification and melee success particle. |
| `UM_ParticleManager`, effect `6420450534834381745` | Created on the defender for sampled hero, neutral, lane trooper and Guardian melee parries, including the two debuff-free Rebuttal hits. Control point 1 repeats the defender's handle and supplies a fallback position. Across 94 hero debuffs with a same-tick defender success state and particle, the closest live enemy in the first standard position frame at or after the effect was the actual attacker in 92 cases. That comparison used the standard 4 Hz position feed. |
| `UM_ParticleManager`, effect `6753467819297483499` | A separate effect on the defender. In `155639809-demo`, all 12 instances matched the same defender and tick of a Counterspell buff (ability `1414025773`, subclass `3903891080`) in the cached `modifiers` feed. The Parry ability entity also reported success for those activations. [Counterspell mechanics](https://deadlock.wiki/Counterspell) |

For a count of hero melee blocks, the existing records support adding the two debuff-free Rebuttal hits as separately attributed events. Their evidence establishes the block and returned damage. The hero debuff remains the evidence for the duration, damage amplification and parry-death window. A defender success or particle alone leaves attacker attribution unresolved.
