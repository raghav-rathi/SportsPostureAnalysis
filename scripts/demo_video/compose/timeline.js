/**
 * The film's scenes, in order. Times are seconds from the start of each scene; rectangles are [x, y, w, h].
 * Window rectangles are on the 1920 x 1080 picture, camera rectangles and cursor points on the 1440 x 900
 * capture. Scenes overlap by XFADE seconds.
 */
export const FPS = 30;
export const XFADE = 0.35;

/** The Seam mark on its 24-unit grid (web/src/ui/Logo.tsx). */
export const MARK = {
  width: 2.4,
  stitches: [
    [12.35, 6.97, 16.37, 5.35],
    [10.83, 11.51, 16.39, 9.26],
    [9.26, 15.4, 14.82, 13.16],
    [7.63, 18.65, 11.65, 17.03],
  ],
};

const FULL = [0, 0, 1440, 900];
/** The window beside the text column, and the wide one that fills the picture. */
const SIDE = [640, 160, 1216, 760];
const WIDE = [60, 52, 1800, 976];
/** The ball page: the video under its top controls, the whole stage card, the review panel. */
const VIDEO = [16, 170, 1008, 547];
const STAGE = [16, 120, 1008, 630];

/** Frames of the pro clip: the hero sequence starts at analysis frame 92 and runs at one frame per film frame. */
const HERO = { first: 92, count: 198, at: 0.35, bfc: 143, ffc: 226, br: 277 };
const heroAt = (frame) => HERO.at + (frame - HERO.first) / FPS;

export const SCENES = [
  { type: "logo", id: "logo", dur: 3.7, tag: "See your action. Know what to work on." },

  {
    type: "app",
    id: "hero",
    dur: 12.4,
    win: [[0, WIDE], [7.1, WIDE], [8.4, SIDE]],
    cam: [[0, VIDEO], [7.1, VIDEO], [8.4, FULL]],
    layers: [{ seq: "seq/hero", count: HERO.count, at: HERO.at }],
    overlay: {
      at: 0.5,
      until: 6.95,
      stamp: "Public clip · super slow motion",
      head: "Brett Lee,<br>frame by frame.",
      credit: "Footage: Kolkata Knight Riders, 2013",
      chips: [
        { at: heroAt(HERO.bfc), label: "Back-foot landing" },
        { at: heroAt(HERO.ffc), label: "Front-foot landing" },
        { at: heroAt(HERO.br), label: "Release" },
      ],
    },
    colFrom: 7.7,
    captions: [
      {
        at: 7.8,
        stamp: "Any clip",
        head: "Tracked in 3D, moment by moment.",
        body: "Seam marks back-foot landing, front-foot landing and release. Each can be nudged by hand. On this clip they were, by 15 to 50 ms.",
      },
    ],
  },

  {
    type: "app",
    id: "fps",
    dur: 6.6,
    win: [[0, SIDE]],
    cam: [[0, FULL], [0.9, FULL], [1.9, [800, 172, 640, 400]], [4.6, [800, 172, 640, 400]], [5.5, FULL]],
    layers: [{ src: "fps_prompt" }, { src: "fps_done", at: 3.0, fade: 0.35 }],
    cursor: [{ at: 2.9, to: [1333, 517], click: true, move: 0.9 }],
    captions: [
      {
        at: 0.2,
        stamp: "Honest by design",
        head: "It asks before it guesses.",
        body: "This clip looked like slow motion. Timings depend on the frame rate, so Seam asked for it first.",
      },
    ],
  },

  { type: "card", id: "yours", ink: true, dur: 2.7, lines: ["Now your own action."], sub: "A phone on a tripod. One ball from the nets." },

  {
    type: "app",
    id: "upload",
    dur: 8.6,
    win: [[0, SIDE]],
    cam: [[0, FULL], [1.0, FULL], [2.0, [100, 310, 900, 562]], [5.7, [100, 310, 900, 562]], [6.5, [100, 300, 1000, 625]]],
    layers: [{ src: "upload_ready" }, { seq: "seq/upload", count: 15, at: 2.0, fps: 5, fade: 0.2 }, { src: "upload_done", at: 5.1, fade: 0.3 }],
    cursor: [
      { at: 1.8, to: [205, 743], click: true },
      { at: 7.4, to: [205, 717], click: true, move: 0.9 },
    ],
    captions: [
      {
        at: 0.2,
        stamp: "01 Film",
        head: "Drop in one ball.",
        body: "Side-on from about ten metres, in slow motion if the phone has it. This clip took about ten seconds to analyse on a GPU.",
      },
    ],
  },

  {
    type: "app",
    id: "review",
    dur: 16.6,
    win: [[0, SIDE]],
    cam: [
      [0, FULL],
      [4.0, FULL],
      [5.1, [300, 270, 560, 350]],
      [6.9, [300, 270, 560, 350]],
      [7.8, [1026, 384, 414, 259]],
      [9.2, [1026, 384, 414, 259]],
      [9.9, [1026, 176, 414, 259]],
      [12.5, [1026, 176, 414, 259]],
      [13.3, [984, 232, 456, 285]],
      [15.0, [984, 232, 456, 285]],
      [15.7, FULL],
    ],
    layers: [
      { src: "rev_glance" },
      { src: "rev_step1", at: 1.9 },
      { src: "rev_step", at: 3.5 },
      { src: "rev_eye", at: 9.4, fade: 0.4 },
      { src: "rev_eye_marked", at: 11.1, fade: 0.15 },
      { src: "rev_next", at: 12.8 },
      { src: "rev_focus_saved", at: 14.6, fade: 0.2 },
    ],
    cursor: [
      { at: 1.8, to: [1136, 742], click: true },
      { at: 3.4, to: [1386, 872], click: true, move: 0.8 },
      { at: 11.1, to: [1210, 290], click: true, move: 0.9 },
      { at: 14.6, to: [1131, 499], click: true, move: 0.9 },
    ],
    captions: [
      { at: 0.2, stamp: "02 Review", head: "A guided review of every ball.", body: "Six moments, one step each. The video jumps to the moment and shows what was measured." },
      { at: 4.4, stamp: "02 Review", head: "Numbers with their likely range.", body: "Front knee at landing: 154°, likely 130 to 178°. That is too wide to call, and Seam says so." },
      { at: 9.5, stamp: "02 Review", head: "Your eye counts too.", body: "Mark what you see. It is kept apart from the measurements and never changes a verdict." },
      { at: 12.9, stamp: "02 Review", head: "Pick one thing to work on.", body: "The mark becomes your focus, with a drill for this week." },
    ],
  },

  {
    type: "app",
    id: "numbers",
    dur: 9.4,
    win: [[0, SIDE]],
    cam: [
      [0, [960, 150, 480, 300]],
      [2.6, [960, 170, 480, 300]],
      [3.0, [960, 150, 480, 300]],
      [3.6, [960, 150, 480, 300]],
      [5.4, [960, 470, 480, 300]],
      [5.9, [960, 470, 480, 300]],
      [6.2, [100, 126, 800, 500]],
      [9.4, [100, 150, 800, 500]],
    ],
    layers: [{ src: "numbers" }, { src: "numbers_usual", at: 2.8 }, { src: "honesty_wont", at: 6.0, fade: 0.35 }],
    captions: [
      {
        at: 0.2,
        stamp: "Honest numbers",
        head: "Every number has its range.",
        body: "Each is set against your own usual. A change is flagged only when it beats the measurement noise.",
      },
      { at: 6.1, stamp: "Honest numbers", head: "It says what it will not do.", body: "No elbow-legality verdict, no injury score and no rating out of 100." },
    ],
  },

  {
    type: "app",
    id: "three",
    dur: 6.7,
    win: [[0, SIDE]],
    cam: [[0, STAGE], [6.7, [70, 160, 900, 562]]],
    layers: [{ seq: "seq/three", count: 150, at: 0.5 }],
    captions: [{ at: 0.2, stamp: "03 See", head: "Turn the action around.", body: "The same delivery in 3D, on the same clock as the video. This is the Brett Lee clip." }],
  },

  {
    type: "app",
    id: "draw",
    dur: 6.6,
    win: [[0, SIDE]],
    cam: [[0, STAGE], [1.3, STAGE], [2.3, [200, 250, 640, 400]], [6.6, [220, 270, 600, 375]]],
    layers: [
      { src: "draw_tools" },
      { src: "draw_angle", at: 1.0, fade: 0.15 },
      { src: "draw_1", at: 2.7, fade: 0.12 },
      { src: "draw_2", at: 3.4, fade: 0.12 },
      { src: "draw_3", at: 4.1, fade: 0.15 },
    ],
    cursor: [
      { at: 1.0, to: [123, 196], click: true },
      { at: 2.7, to: [535, 427], click: true, move: 1.0 },
      { at: 3.4, to: [488, 466], click: true, move: 0.5 },
      { at: 4.1, to: [465, 524], click: true, move: 0.5 },
    ],
    captions: [{ at: 0.2, stamp: "04 Draw", head: "Draw on any frame.", body: "Angles snap to the joints. You get the flat angle and the 3D one with its range." }],
  },

  {
    type: "app",
    id: "compare",
    dur: 10.2,
    win: [[0, SIDE]],
    cam: [[0, FULL], [5.5, FULL], [6.5, [16, 470, 880, 550]], [7.7, [16, 470, 880, 550]], [8.9, [480, 470, 880, 550]], [10.2, [480, 470, 880, 550]]],
    layers: [{ seq: "seq/compare", count: 85, at: 0.6, fps: 20 }, { src: "compare_numbers", at: 5.4 }],
    captions: [
      { at: 0.2, stamp: "05 Compare", head: "Two balls, one clock.", body: "Lined up at front-foot landing and stepped together, frame for frame." },
      {
        at: 5.5,
        stamp: "05 Compare",
        head: "What really changed.",
        body: "Back foot to front foot took 66 ms longer on the second ball. The other measures show no detectable change.",
      },
    ],
  },

  {
    type: "app",
    id: "improve",
    dur: 14.6,
    win: [[0, SIDE]],
    cam: [
      [0, FULL],
      [1.2, FULL],
      [2.4, [90, 420, 1200, 480]],
      [3.4, [90, 420, 1200, 480]],
      [3.8, FULL],
      [5.8, [60, 100, 1320, 800]],
      [6.2, [60, 60, 1320, 820]],
      [7.8, [60, 60, 1320, 820]],
      [8.2, FULL],
      [9.0, FULL],
      [10.0, [80, 380, 1280, 500]],
      [11.4, [80, 400, 1280, 500]],
      [11.8, FULL],
      [14.6, [40, 20, 1360, 850]],
    ],
    layers: [{ src: "learn" }, { src: "lesson", at: 3.5 }, { src: "lesson_check", at: 5.9 }, { src: "plan", at: 7.9 }, { src: "home", at: 11.6 }],
    captions: [
      {
        at: 0.2,
        stamp: "06 Improve",
        head: "Learn the action.",
        body: "Six short lessons. A reference figure beside your own frame, what to look for and the common faults.",
      },
      {
        at: 8.0,
        stamp: "06 Improve",
        head: "One focus. A drill. A retest.",
        body: "25 drills, sorted by level. Practise one thing, then film again from the same spot to see if it changed.",
      },
      { at: 11.7, stamp: "06 Improve", head: "Home says what to do next.", body: "Film, review, practise, retest. One step at a time." },
    ],
  },

  {
    type: "app",
    id: "track",
    dur: 9.4,
    win: [[0, SIDE]],
    cam: [[0, FULL], [1.0, FULL], [2.2, [60, 380, 1320, 520]], [4.6, [60, 380, 1320, 520]], [4.9, FULL], [5.8, FULL], [6.8, [96, 150, 800, 500]], [9.4, [96, 250, 800, 500]]],
    layers: [{ src: "progress" }, { src: "workload", at: 4.8 }],
    captions: [
      { at: 0.2, stamp: "07 Track", head: "See it over time.", body: "Every ball with its range, session by session, from the same camera spot." },
      { at: 4.9, stamp: "07 Track", head: "Keep the load sensible.", body: "Log each session. Juniors are checked against the published limits for their age." },
    ],
  },

  {
    type: "app",
    id: "more",
    dur: 8.0,
    win: [[0, SIDE]],
    cam: [[0, FULL], [1.2, FULL], [2.2, [1010, 540, 430, 269]], [3.9, [1010, 540, 430, 269]], [4.2, FULL], [5.2, FULL], [6.2, [90, 100, 1000, 625]], [8.0, [90, 100, 1000, 625]]],
    layers: [{ src: "flight" }, { src: "squad", at: 4.1 }],
    captions: [
      {
        at: 0.2,
        stamp: "08 More",
        head: "Ball speed, line and length.",
        body: "From one tap on the bounce, on a calibrated clip. Shown on a synthetic sample ball.",
      },
      { at: 4.2, stamp: "08 More", head: "Coach a squad.", body: "Every bowler's last session, focus and week in one list." },
    ],
  },

  {
    type: "phones",
    id: "phones",
    dur: 5.6,
    stamp: "Anywhere",
    head: "Works on your phone.",
    body: "Record with a framing check, run the delay mirror at nets, or pair two phones.",
    pills: ["Live camera", "Delay mirror", "Net session", "Two phones"],
    phones: ["ph_home", "ph_review", "ph_plan"],
  },

  { type: "card", id: "local", ink: true, dur: 3.4, lines: ["It runs on your", "own computer."], sub: "No account. Your video stays on your machines." },

  {
    type: "logo",
    id: "outro",
    outro: true,
    dur: 5.2,
    tag: "See your action. Know what to work on.",
    url: "github.com/raghav-rathi/SportsPostureAnalysis",
    legal:
      "Demo footage is public video, analysed for this demo. Brett Lee: Kolkata Knight Riders, 2013. Net practice: Gaurav on YouTube, 2023. The club bowler's name in the app is made up.",
  },
];
