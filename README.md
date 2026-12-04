# Daily Vampire

A client-side playful helper to keep the time in a daily scrum.
Count Dracula (monocle, high-collared cape, a mug labeled `DEV`) sips his coffee while you talk. Finish before sunrise, or he turns to dust.

Plain static files: no build step, no dependencies, no network requests at all.
Open `index.html` in a browser, or serve the folder with any static web server.

Based on the idea and layout of [Daily Frog](https://github.com/smurf667/daily-frog) and [Daily Code Monkey](https://github.com/smurf667/daily-code-monkey).

## How it works

- Set the time limit per round with the +/- buttons (30s steps, default 2:30). The last selected limit is saved in local storage and restored when the app is reopened. It is locked after the first round starts and can be changed again in a new session.
- **Start/Stop** runs or pauses the timer. **Next** records the current round and immediately starts the next one (Dracula is back to groggy with a full mug). **Finish** ends the session and shows the summary (rounds with 0:00 elapsed are not counted).
- Dracula reacts to the share of the time limit that has been used:

  | Used | State | What happens |
  |------|-------|--------------|
  | 0–50% | Groggy & sipping | Heavy half-closed eyelids, a slump, under-eye shadows, the odd yawn. He periodically raises the mug for a sip; the coffee level in the mug's glass window drops in proportion to the time used. Calm starry night with a full moon. |
  | 50–85% | Caffeinated & alert | Posture straightens, eyes open wide, the monocle glints. The sky shifts from midnight blue to twilight purple, the moon sinks, 1–2 bats start flying lazily. |
  | 85–100% | Over-caffeinated panic | The mug is empty and tilted, caffeine jitter, darting eyes, sweat drops, 3–5 bats flutter frantically. Orange and pink dawn creeps over the horizon and rim-lights his cape. |
  | 100% | Sunrise & poof | A golden sun rises over the sill, a diagonal sunbeam hits him, a puff of smoke and sparkles, and he collapses into a pile of ash. His monocle, folded cape and empty mug drop onto the pile. |
  | over 100% | Overtime | The ash pile coughs a small puff of smoke now and then, and a little bat flutters down to hover bewildered over the monocle. |

- The thresholds are fractions of the limit, so they behave the same for 30 seconds or 10 minutes (see `ALERT_AT`, `PANIC_AT` and `POOF_AT` at the top of `app.js`).
- All poses are blended from smoothed phase weights driven every frame by `requestAnimationFrame`, so phase changes and resets (**Next**, new session) ease instead of jumping.
- The status message changes every 20s (and whenever a new phase starts) with a brief fade.
- Sound is disabled by default and can be enabled with the speaker button (see below).
- The scene is an original SVG drawing (no external assets). With `prefers-reduced-motion` the movement is damped.

## Attribution

The initial application and SVG were created using [Claude](https://claude.ai).

**Sounds**

| File | Attribution |
|------|-------------|
| `sip.mp3` | slurp3.wav by herraportti -- https://freesound.org/s/436651/ -- License: Creative Commons 0 |
| `yawn.mp3` | Yawn Male by alegemaate -- https://freesound.org/s/364695/ -- License: Creative Commons 0 |
| `glint.mp3` | UI Hover Glass Ping by Qvantor -- https://freesound.org/s/878247/ -- License: Creative Commons 0 |
| `flutter.mp3` | Flapping 4 by NearTheAtmoshphere -- https://freesound.org/s/676456/ -- License: Creative Commons 0 |
| `sunrise.mp3` | 8. Toaster rise by AlixTwix6 -- https://freesound.org/s/800536/ -- License: Creative Commons 0<br>Cartoon Rise and Fall.wav by se2001 -- https://freesound.org/s/481797/ -- License: Creative Commons 0 |
| `poof.mp3` | Poof/Puff by JustInvoke -- https://freesound.org/s/446124/ -- License: Attribution 4.0 |
| `cough.mp3` | Dusting Chocolate by sokworks -- https://freesound.org/s/868463/ -- License: Creative Commons 0 |

File names, loop behaviour and volume are configured in `SOUND_FILES` in `app.js`. Browsers require a user gesture before playing audio, so sound starts after pressing the speaker or Start button.
