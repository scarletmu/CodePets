// Placeholder 16x16 pet sprites, one per state (+ a blink frame).
//
// These stand in for the user's importable 8-bit art: a 16x16 1-bit grid that
// the layout scales into the sprite slot. They're code-generated from one body
// blob + a per-state feature overlay (eyes/mouth/extras) so the creature stays
// consistent across states and is easy to tweak. When real sprites land, the
// import pipeline emits grids in exactly this shape (rows of '#'/'.').

const N = 16;

// rounded blob body — dark fill; features are punched as light (off) holes,
// which read as eyes/mouth on the reflective LCD (dark ink, pale ground).
const BODY = [
  '.....######.....',
  '...##########...',
  '..############..',
  '.##############.',
  '################',
  '################',
  '################',
  '################',
  '################',
  '################',
  '################',
  '.##############.',
  '..############..',
  '...##########...',
  '....########....',
  '.....######.....',
];

function blank() { return Array.from({ length: N }, () => Array(N).fill('.')); }

function grid(rows) { return rows.map((r) => r.split('')); }

function toStrings(g) { return g.map((r) => r.join('')); }

// set a run of cells in a row to a value
function hspan(g, row, c0, c1, ch) { for (let c = c0; c <= c1; c++) g[row][c] = ch; }
function set(g, row, col, ch) { if (g[row] && g[row][col] !== undefined) g[row][col] = ch; }

// Build a creature: clone body, punch eyes + mouth (and optional extras).
// eye styles: 'open' (2x2 hole), 'wide' (3x3 hole), 'closed' (1-row dash),
//             'x' (an X made of holes). mouth styles below.
function creature({ eyes = 'open', mouth = 'flat', extras = null } = {}) {
  const g = grid(BODY);
  const LX = 4, RX = 10;          // left/right eye anchor columns
  const EY = 6;                   // eye top row
  const drawEye = (cx) => {
    if (eyes === 'closed') { hspan(g, EY + 1, cx, cx + 1, '.'); }
    else if (eyes === 'wide') {
      for (let r = 0; r < 3; r++) hspan(g, EY + r, cx - 1, cx + 1, '.');
      set(g, EY + 1, cx, '#');    // pupil dot
    } else if (eyes === 'x') {
      // light X in a 3x3 area: corners + center (dead eyes)
      for (const [dr, dc] of [[0, 0], [0, 2], [1, 1], [2, 0], [2, 2]]) {
        set(g, EY + dr, cx - 1 + dc, '.');
      }
    } else { // open
      for (let r = 0; r < 2; r++) hspan(g, EY + r, cx, cx + 1, '.');
    }
  };
  drawEye(LX);
  drawEye(RX);

  const MR = 11; // mouth row
  if (mouth === 'flat') hspan(g, MR, 6, 9, '.');
  else if (mouth === 'smile') { hspan(g, MR, 6, 9, '.'); set(g, MR - 1, 5, '.'); set(g, MR - 1, 10, '.'); }
  else if (mouth === 'open') { hspan(g, MR, 6, 9, '.'); hspan(g, MR + 1, 7, 8, '.'); }
  else if (mouth === 'o') { hspan(g, MR, 7, 8, '.'); set(g, MR - 1, 7, '.'); set(g, MR - 1, 8, '.'); set(g, MR + 1, 7, '.'); set(g, MR + 1, 8, '.'); }
  else if (mouth === 'grit') {            // gritted teeth: 5x2 light bar w/ dark teeth
    hspan(g, MR, 5, 9, '.'); hspan(g, MR + 1, 5, 9, '.');
    for (const c of [6, 8]) { set(g, MR, c, '#'); set(g, MR + 1, c, '#'); }
  }

  if (extras) extras(g);
  return toStrings(g);
}

export const SPRITES = {
  // sleepy: closed eyes, calm mouth
  IDLE: creature({ eyes: 'closed', mouth: 'flat' }),
  // blink/breath frame for IDLE animation
  IDLE_ALT: creature({ eyes: 'closed', mouth: 'smile' }),
  // focused & working: gritted determined mouth
  RUNNING: creature({ eyes: 'open', mouth: 'grit' }),
  RUNNING_ALT: creature({ eyes: 'closed', mouth: 'grit' }), // blink while working
  // surprised, needs you: wide eyes + round mouth
  WAITING: creature({ eyes: 'wide', mouth: 'o' }),
  WAITING_ALT: creature({ eyes: 'wide', mouth: 'open' }),
  // dead: x eyes
  OFFLINE: creature({ eyes: 'x', mouth: 'flat' }),
};

export const SPRITE_N = N;
