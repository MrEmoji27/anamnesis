import { applyAccentInk } from './accentInk';
import { applyCustomTokens, findCustomTheme, isCustomThemeId } from './customTheme';
const THEME_KEY = 'anamnesis.theme';

export type ThemeId =
  | 'parchment' | 'midnight' | 'slate' | 'sepia' | 'terminal'
  | 'matrix' | 'amber' | 'ocean' | 'dracula' | 'mono'
  | 'tokyo-night' | 'gruvbox' | 'catppuccin' | 'nord' | 'rose-pine'
  | 'everforest' | 'kanagawa' | 'ayu-mirage' | 'hackerman' | 'osaka-jade'
  | 'matte-black' | 'vantablack' | 'miasma' | 'ristretto' | 'ethereal'
  | 'catppuccin-latte' | 'flexoki-light' | 'rose-pine-dawn' | 'gruvbox-light'
  | 'everforest-light' | 'nord-light' | 'sakura'
  | 'blueprint' | 'newsprint' | 'matcha' | 'coral-dusk'
  | 'neon-dusk' | 'bloodmoon' | 'lavender-fields' | 'golden-hour' | 'mint-breeze'
  | 'honey' | 'smoke' | 'citrus' | 'dusk-rose' | 'desert' | 'seafoam'
  // v0.8.5 - placed in the hue gaps the first 48 left.
  | 'petrol' | 'moss' | 'aubergine' | 'claret' | 'cocoa'
  | 'celadon' | 'glacier' | 'orchid' | 'overcast' | 'clay' | 'chalk';

export type ThemeColors = {
  bg: string;
  bright: string;
  sidebar: string;
  accent: string;
  ink: string;
  inkFaint: string;
};

export type ThemeMeta = {
  id: ThemeId;
  label: string;
  swatch: string;
  dark: boolean;
  group: 'classic' | 'dark' | 'light';
  colors: ThemeColors;
};

/**
 * v0.8.5 - the order the picker shows a group in.
 *
 * THEMES itself is in the order themes were written, which is chronological:
 * the eleven added in 0.8.5 all sat at the end of their group, so the picker
 * read as "the collection, and then some newer ones". Fifty-nine of anything
 * needs an order someone can scan.
 *
 * Sorted by the hue of the background, so neighbours look like neighbours.
 * Themes with no hue worth speaking of -- the greys and the near-blacks -- are
 * grouped at the end rather than sorted as red, which is what a hue of 0
 * would otherwise make them.
 */
export function themeHue(hex: string): { hue: number; sat: number; chroma: number; val: number } {
  const [r, g, b] = [1, 3, 5].map(i => parseInt(hex.slice(i, i + 2), 16) / 255);
  const max = Math.max(r, g, b);
  const min = Math.min(r, g, b);
  const d = max - min;
  let hue = 0;
  if (d) {
    hue = max === r ? 60 * (((g - b) / d) % 6)
      : max === g ? 60 * ((b - r) / d + 2)
        : 60 * ((r - g) / d + 4);
  }
  return { hue: (hue + 360) % 360, sat: max ? d / max : 0, chroma: d, val: max };
}

/**
 * Below this the background is a grey and its hue means nothing.
 *
 * Measured as chroma, the plain distance between the channels, rather than as
 * saturation. Saturation is chroma divided by brightness, so a pale theme
 * scores low on it by definition: at a 0.12 saturation bar almost every light
 * theme counted as neutral and the whole light section sorted by lightness,
 * which is why Chalk sat in the middle of it and Lavender Fields landed
 * between two yellows.
 */
const NEUTRAL_CHROMA = 0.015;

export function sortedThemes(group: ThemeMeta['group']): ThemeMeta[] {
  return THEMES.filter(t => t.group === group).sort((a, b) => {
    const x = themeHue(a.colors.bg);
    const y = themeHue(b.colors.bg);
    const xNeutral = x.chroma < NEUTRAL_CHROMA;
    const yNeutral = y.chroma < NEUTRAL_CHROMA;
    if (xNeutral !== yNeutral) return xNeutral ? 1 : -1;
    // Among the greys, light to dark reads better than an arbitrary hue.
    if (xNeutral) return y.val - x.val;
    return x.hue - y.hue || y.val - x.val;
  });
}

export const THEMES: ThemeMeta[] = [
  // ── Classic ──────────────────────────────────────────────
  {
    id: 'parchment', label: 'Parchment', swatch: '#e8e3d7', dark: false, group: 'classic',
    colors: { bg: '#e8e3d7', bright: '#fbf8ef', sidebar: '#f4f0e6', accent: '#3e7d6a', ink: '#27251f', inkFaint: '#9a927f' },
  },
  {
    id: 'midnight', label: 'Midnight', swatch: '#12100e', dark: true, group: 'classic',
    colors: { bg: '#12100e', bright: '#211f1b', sidebar: '#1c1a17', accent: '#4aab8a', ink: '#ddd8ce', inkFaint: '#5c5650' },
  },
  {
    id: 'slate', label: 'Slate', swatch: '#0e1120', dark: true, group: 'classic',
    colors: { bg: '#0e1120', bright: '#1a2038', sidebar: '#141828', accent: '#7ec8a0', ink: '#c9d0e8', inkFaint: '#404868' },
  },
  {
    id: 'sepia', label: 'Sepia', swatch: '#f2e8d4', dark: false, group: 'classic',
    colors: { bg: '#f2e8d4', bright: '#fdf8f0', sidebar: '#f8f0e2', accent: '#7a4820', ink: '#2a1806', inkFaint: '#a07858' },
  },
  {
    id: 'terminal', label: 'Terminal', swatch: '#020802', dark: true, group: 'classic',
    colors: { bg: '#020802', bright: '#0a1a0a', sidebar: '#061406', accent: '#00e838', ink: '#00e838', inkFaint: '#005010' },
  },
  // ── Dark ─────────────────────────────────────────────────
  {
    id: 'tokyo-night', label: 'Tokyo Night', swatch: '#1a1b2e', dark: true, group: 'dark',
    colors: { bg: '#1a1b2e', bright: '#24283b', sidebar: '#1f2335', accent: '#7aa2f7', ink: '#c0caf5', inkFaint: '#414868' },
  },
  {
    id: 'catppuccin', label: 'Catppuccin', swatch: '#1e1e2e', dark: true, group: 'dark',
    colors: { bg: '#1e1e2e', bright: '#45475a', sidebar: '#313244', accent: '#cba6f7', ink: '#cdd6f4', inkFaint: '#585b72' },
  },
  {
    id: 'dracula', label: 'Dracula', swatch: '#282a36', dark: true, group: 'dark',
    colors: { bg: '#282a36', bright: '#44475a', sidebar: '#383a59', accent: '#bd93f9', ink: '#f8f8f2', inkFaint: '#5a5868' },
  },
  {
    id: 'gruvbox', label: 'Gruvbox', swatch: '#282828', dark: true, group: 'dark',
    colors: { bg: '#282828', bright: '#504945', sidebar: '#3c3836', accent: '#b8bb26', ink: '#ebdbb2', inkFaint: '#665c54' },
  },
  {
    id: 'nord', label: 'Nord', swatch: '#2e3440', dark: true, group: 'dark',
    colors: { bg: '#2e3440', bright: '#434c5e', sidebar: '#3b4252', accent: '#88c0d0', ink: '#eceff4', inkFaint: '#4c566a' },
  },
  {
    id: 'rose-pine', label: 'Rose Pine', swatch: '#191724', dark: true, group: 'dark',
    colors: { bg: '#191724', bright: '#312e48', sidebar: '#26233a', accent: '#c4a7e7', ink: '#e0def4', inkFaint: '#524f67' },
  },
  {
    id: 'kanagawa', label: 'Kanagawa', swatch: '#1f1f28', dark: true, group: 'dark',
    colors: { bg: '#1f1f28', bright: '#363646', sidebar: '#2a2a37', accent: '#7e9cd8', ink: '#dcd7ba', inkFaint: '#4a4848' },
  },
  {
    id: 'everforest', label: 'Everforest', swatch: '#272e33', dark: true, group: 'dark',
    colors: { bg: '#272e33', bright: '#374145', sidebar: '#2e383c', accent: '#a7c080', ink: '#d3c6aa', inkFaint: '#525048' },
  },
  {
    id: 'ayu-mirage', label: 'Ayu Mirage', swatch: '#1f2430', dark: true, group: 'dark',
    colors: { bg: '#1f2430', bright: '#2d3648', sidebar: '#242b38', accent: '#ffb454', ink: '#cccac2', inkFaint: '#484848' },
  },
  {
    id: 'ethereal', label: 'Ethereal', swatch: '#0d0a14', dark: true, group: 'dark',
    colors: { bg: '#0d0a14', bright: '#201628', sidebar: '#16101e', accent: '#c4a0e8', ink: '#e0d0f8', inkFaint: '#504868' },
  },
  {
    id: 'osaka-jade', label: 'Osaka Jade', swatch: '#1a2a24', dark: true, group: 'dark',
    colors: { bg: '#1a2a24', bright: '#253d33', sidebar: '#1f342c', accent: '#78e4b0', ink: '#b0e8c8', inkFaint: '#2a5840' },
  },
  {
    id: 'ocean', label: 'Ocean', swatch: '#061520', dark: true, group: 'dark',
    colors: { bg: '#061520', bright: '#102840', sidebar: '#0a2035', accent: '#00aaff', ink: '#b0d8f0', inkFaint: '#2a4860' },
  },
  {
    id: 'miasma', label: 'Miasma', swatch: '#1a1309', dark: true, group: 'dark',
    colors: { bg: '#1a1309', bright: '#32240e', sidebar: '#261c0d', accent: '#bf8740', ink: '#d4a96a', inkFaint: '#503818' },
  },
  {
    id: 'ristretto', label: 'Ristretto', swatch: '#1a0f0b', dark: true, group: 'dark',
    colors: { bg: '#1a0f0b', bright: '#321e18', sidebar: '#261712', accent: '#e8865a', ink: '#e8c0a8', inkFaint: '#604038' },
  },
  {
    id: 'amber', label: 'Amber', swatch: '#1a0e00', dark: true, group: 'dark',
    colors: { bg: '#1a0e00', bright: '#3a2400', sidebar: '#2a1800', accent: '#ffb000', ink: '#ffe0a0', inkFaint: '#7a5020' },
  },
  {
    id: 'matrix', label: 'Matrix', swatch: '#0d0208', dark: true, group: 'dark',
    colors: { bg: '#0d0208', bright: '#1a2b1e', sidebar: '#0a1a0c', accent: '#00ff41', ink: '#c8ffce', inkFaint: '#3a6040' },
  },
  {
    id: 'hackerman', label: 'Hackerman', swatch: '#000000', dark: true, group: 'dark',
    colors: { bg: '#000000', bright: '#121212', sidebar: '#0a0a0a', accent: '#00ff00', ink: '#00ff41', inkFaint: '#005010' },
  },
  {
    id: 'vantablack', label: 'Vantablack', swatch: '#000000', dark: true, group: 'dark',
    colors: { bg: '#000000', bright: '#0c0c0c', sidebar: '#060606', accent: '#505050', ink: '#606060', inkFaint: '#282828' },
  },
  {
    id: 'matte-black', label: 'Matte Black', swatch: '#111111', dark: true, group: 'dark',
    colors: { bg: '#111111', bright: '#222222', sidebar: '#1a1a1a', accent: '#c0c0c0', ink: '#d0d0d0', inkFaint: '#484848' },
  },
  {
    id: 'mono', label: 'Mono', swatch: '#121212', dark: true, group: 'dark',
    colors: { bg: '#121212', bright: '#2a2a2a', sidebar: '#1e1e1e', accent: '#e0e0e0', ink: '#e0e0e0', inkFaint: '#505050' },
  },
  // ── Light ────────────────────────────────────────────────
  {
    id: 'catppuccin-latte', label: 'Catppuccin Latte', swatch: '#eff1f5', dark: false, group: 'light',
    colors: { bg: '#eff1f5', bright: '#dce0e8', sidebar: '#e6e9ef', accent: '#8839ef', ink: '#4c4f69', inkFaint: '#9ca0b0' },
  },
  {
    id: 'flexoki-light', label: 'Flexoki Light', swatch: '#fffcf0', dark: false, group: 'light',
    colors: { bg: '#fffcf0', bright: '#e6e4d9', sidebar: '#f2f0e5', accent: '#24837b', ink: '#100f0f', inkFaint: '#9d9b97' },
  },
  {
    id: 'rose-pine-dawn', label: 'Rose Pine Dawn', swatch: '#faf4ed', dark: false, group: 'light',
    colors: { bg: '#faf4ed', bright: '#f2e9e1', sidebar: '#fffaf3', accent: '#907aa9', ink: '#575279', inkFaint: '#9893a5' },
  },
  {
    id: 'gruvbox-light', label: 'Gruvbox Light', swatch: '#fbf1c7', dark: false, group: 'light',
    colors: { bg: '#fbf1c7', bright: '#ebdbb2', sidebar: '#f2e5bc', accent: '#79740e', ink: '#3c3836', inkFaint: '#928374' },
  },
  {
    id: 'everforest-light', label: 'Everforest Light', swatch: '#fdf6e3', dark: false, group: 'light',
    colors: { bg: '#fdf6e3', bright: '#efebd4', sidebar: '#f4f0d9', accent: '#8da101', ink: '#5c6a72', inkFaint: '#a6b0a0' },
  },
  {
    id: 'nord-light', label: 'Nord Light', swatch: '#eceff4', dark: false, group: 'light',
    colors: { bg: '#eceff4', bright: '#d8dee9', sidebar: '#e5e9f0', accent: '#5e81ac', ink: '#2e3440', inkFaint: '#8a94a8' },
  },
  {
    id: 'sakura', label: 'Sakura', swatch: '#fdf2f4', dark: false, group: 'light',
    colors: { bg: '#fdf2f4', bright: '#f8dee4', sidebar: '#fae8ec', accent: '#d4567a', ink: '#4a2b32', inkFaint: '#c29aa4' },
  },
  {
    id: 'blueprint', label: 'Blueprint', swatch: '#d7e6f2', dark: false, group: 'light',
    colors: { bg: '#d7e6f2', bright: '#eef5fb', sidebar: '#e2edf6', accent: '#0a66c2', ink: '#10293f', inkFaint: '#8aa6bd' },
  },
  {
    id: 'newsprint', label: 'Newsprint', swatch: '#f0efe9', dark: false, group: 'light',
    colors: { bg: '#e8e7df', bright: '#f7f6f0', sidebar: '#efeee6', accent: '#c22b22', ink: '#191919', inkFaint: '#9b9a92' },
  },
  {
    id: 'matcha', label: 'Matcha', swatch: '#e3ead2', dark: false, group: 'light',
    colors: { bg: '#dde5c8', bright: '#f2f5e6', sidebar: '#e7edd6', accent: '#5d8a2f', ink: '#2c3618', inkFaint: '#99a37e' },
  },
  {
    id: 'coral-dusk', label: 'Coral Dusk', swatch: '#fcdfd0', dark: false, group: 'light',
    colors: { bg: '#f9d6c4', bright: '#fdf0e7', sidebar: '#fbe3d4', accent: '#d9472b', ink: '#4d2335', inkFaint: '#c39a8c' },
  },
  {
    id: 'neon-dusk', label: 'Neon Dusk', swatch: '#12071e', dark: true, group: 'dark',
    colors: { bg: '#12071e', bright: '#1e0f30', sidebar: '#180b28', accent: '#ff2d9e', ink: '#f0d0f8', inkFaint: '#5a2060' },
  },
  {
    id: 'bloodmoon', label: 'Bloodmoon', swatch: '#120508', dark: true, group: 'dark',
    colors: { bg: '#120508', bright: '#1e0b0e', sidebar: '#160608', accent: '#cc2222', ink: '#f0caca', inkFaint: '#602020' },
  },
  {
    id: 'lavender-fields', label: 'Lavender Fields', swatch: '#e2d8f8', dark: false, group: 'light',
    colors: { bg: '#f0ebff', bright: '#e2d8f8', sidebar: '#e8e0f8', accent: '#6b3fa0', ink: '#1a0a33', inkFaint: '#9480b8' },
  },
  {
    id: 'golden-hour', label: 'Golden Hour', swatch: '#f9edcc', dark: false, group: 'light',
    colors: { bg: '#fdf6e3', bright: '#f9edcc', sidebar: '#fbf0d0', accent: '#c47d0a', ink: '#2a1800', inkFaint: '#b89050' },
  },
  {
    id: 'mint-breeze', label: 'Mint Breeze', swatch: '#ddf2e8', dark: false, group: 'light',
    colors: { bg: '#f0faf5', bright: '#ddf2e8', sidebar: '#e4f5ec', accent: '#1e7d4f', ink: '#0e3322', inkFaint: '#6aaa88' },
  },
  {
    id: 'honey', label: 'Honey', swatch: '#fce9a4', dark: false, group: 'light',
    colors: { bg: '#fef8e1', bright: '#fce9a4', sidebar: '#fdf0c0', accent: '#b87800', ink: '#281a00', inkFaint: '#c0983a' },
  },
  {
    id: 'smoke', label: 'Smoke', swatch: '#e8e8ec', dark: false, group: 'light',
    colors: { bg: '#f4f4f6', bright: '#e8e8ec', sidebar: '#eeeeef', accent: '#4a5060', ink: '#1a1c22', inkFaint: '#9a9ca8' },
  },
  {
    id: 'citrus', label: 'Citrus', swatch: '#f8f4c0', dark: false, group: 'light',
    colors: { bg: '#fefce8', bright: '#f8f4c0', sidebar: '#fdf8d0', accent: '#a08000', ink: '#2a2400', inkFaint: '#b0a040' },
  },
  {
    id: 'dusk-rose', label: 'Dusk Rose', swatch: '#f0dde4', dark: false, group: 'light',
    colors: { bg: '#f8eff2', bright: '#f0dde4', sidebar: '#f4e4ea', accent: '#9c3a54', ink: '#2e0f18', inkFaint: '#b88090' },
  },
  {
    id: 'desert', label: 'Desert', swatch: '#eddfc0', dark: false, group: 'light',
    colors: { bg: '#f7edda', bright: '#eddfc0', sidebar: '#f2e4c8', accent: '#a0602a', ink: '#28180a', inkFaint: '#b89060' },
  },
  {
    id: 'seafoam', label: 'Seafoam', swatch: '#c8eeea', dark: false, group: 'light',
    colors: { bg: '#edfaf6', bright: '#c8eeea', sidebar: '#daf4ed', accent: '#1a8a7a', ink: '#0a2824', inkFaint: '#70b0a8' },
  },
  {
    id: 'petrol', label: 'Petrol', swatch: '#1b3a42', dark: true, group: 'dark',
    colors: { bg: '#0d1f24', bright: '#1b3a42', sidebar: '#132c33', accent: '#4fc3c7', ink: '#cfe6e8', inkFaint: '#859a9e' },
  },
  {
    id: 'moss', label: 'Moss', swatch: '#303a25', dark: true, group: 'dark',
    colors: { bg: '#1b2114', bright: '#303a25', sidebar: '#242c1b', accent: '#a3c46a', ink: '#dce4cc', inkFaint: '#939a86' },
  },
  {
    id: 'aubergine', label: 'Aubergine', swatch: '#3a2946', dark: true, group: 'dark',
    colors: { bg: '#211628', bright: '#3a2946', sidebar: '#2c1e35', accent: '#c98bdd', ink: '#e6d8ee', inkFaint: '#9b8ea3' },
  },
  {
    id: 'claret', label: 'Claret', swatch: '#40242c', dark: true, group: 'dark',
    colors: { bg: '#241318', bright: '#40242c', sidebar: '#301a21', accent: '#d97a8c', ink: '#f0d8dc', inkFaint: '#a28d92' },
  },
  {
    id: 'cocoa', label: 'Cocoa', swatch: '#48372a', dark: true, group: 'dark',
    colors: { bg: '#2a1f18', bright: '#48372a', sidebar: '#372a20', accent: '#c78f5e', ink: '#eeddcc', inkFaint: '#a49588' },
  },
  {
    id: 'celadon', label: 'Celadon', swatch: '#d8e6d0', dark: false, group: 'light',
    colors: { bg: '#f1f6ed', bright: '#d8e6d0', sidebar: '#e5eee0', accent: '#4f7d46', ink: '#182215', inkFaint: '#6a7367' },
  },
  {
    id: 'glacier', label: 'Glacier', swatch: '#cde5ee', dark: false, group: 'light',
    colors: { bg: '#edf5f8', bright: '#cde5ee', sidebar: '#dfeef3', accent: '#20748f', ink: '#132630', inkFaint: '#66757c' },
  },
  {
    id: 'orchid', label: 'Orchid', swatch: '#e5d8ee', dark: false, group: 'light',
    colors: { bg: '#f7f2f9', bright: '#e5d8ee', sidebar: '#efe6f4', accent: '#8244a8', ink: '#221828', inkFaint: '#736b77' },
  },
  {
    id: 'overcast', label: 'Overcast', swatch: '#c4ccd4', dark: false, group: 'light',
    colors: { bg: '#dfe4e9', bright: '#c4ccd4', sidebar: '#d2d9df', accent: '#3a6382', ink: '#141a21', inkFaint: '#61676d' },
  },
  {
    id: 'clay', label: 'Clay', swatch: '#e8d5cb', dark: false, group: 'light',
    colors: { bg: '#f8f0ec', bright: '#e8d5cb', sidebar: '#f1e4dd', accent: '#a8552f', ink: '#261610', inkFaint: '#766964' },
  },
  {
    id: 'chalk', label: 'Chalk', swatch: '#e6e6e6', dark: false, group: 'light',
    colors: { bg: '#fdfdfd', bright: '#e6e6e6', sidebar: '#f2f2f2', accent: '#4a4a4a', ink: '#141414', inkFaint: '#6d6d6d' },
  },
];

export const themeService = {
  load(): ThemeId {
    const stored = localStorage.getItem(THEME_KEY) ?? localStorage.getItem('chronicle.theme');
    return (stored as ThemeId | null) ?? 'parchment';
  },

  /**
   * `id` may name a built-in or a custom theme.
   *
   * A custom theme leaves data-theme pointing at its base, so every token it
   * does not derive still resolves from the base block, and writes the derived
   * ones as inline properties on top. An id naming a theme that has since been
   * deleted falls back to the default, the way an unknown background id does.
   */
  /**
   * Paint a theme.
   *
   * `persist` is false when the theme belongs to one diary rather than to the
   * app: showing a diary's own look must not overwrite the shared theme, or
   * merely visiting that diary would repaint every diary that follows the
   * shared look.
   */
  apply(id: ThemeId | string, diaryAccent?: string, persist = true) {
    const root = document.documentElement;
    const custom = isCustomThemeId(id) ? findCustomTheme(id) : null;
    const effective = (custom?.base ?? id) as ThemeId;
    const meta = THEMES.find(t => t.id === effective) ?? THEMES[0];

    root.setAttribute('data-theme', meta.id);
    root.style.colorScheme = meta.dark ? 'dark' : 'light';
    // Clears the previous theme's tokens whether or not this one is custom.
    applyCustomTokens(root, custom);
    if (!custom) delete root.dataset.customTheme;
    if (persist) localStorage.setItem(THEME_KEY, id);

    // One writer for --accent, deliberately.
    //
    // The diary colour and the custom theme both want this variable, and when
    // App set it directly from three separate effects the winner depended on
    // effect ordering: after a reload the diary colour landed last and a theme
    // saved as orange rendered in the diary's green. Deciding it here means
    // there is one place that can be wrong, and it is idempotent, so callers
    // can re-apply freely.
    if (custom) {
      root.style.setProperty('--accent', custom.accent);
    } else if (diaryAccent) {
      root.style.setProperty('--accent', diaryAccent);
    } else {
      // A diary with no colour of its own falls back to the theme's accent,
      // which means clearing the inline property rather than leaving the last
      // diary's colour behind.
      root.style.removeProperty('--accent');
    }
    applyAccentInk(root);
  },
};
