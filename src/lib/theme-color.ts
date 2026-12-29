/**
 * The colour the top bar paints (`--background` in globals.css) for each
 * theme. layout.tsx emits it as the `theme-color` meta tags; ThemeProvider
 * repoints them at the theme picked in the app, so Safari's bars follow it.
 */
export const THEME_COLOR = { light: "#fafaf7", dark: "#0a0a0b" } as const;
