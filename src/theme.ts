/**
 * Light/Dark/Auto theme control: one bare top-bar icon (sun, moon, half)
 * opening a dropdown with icon, label, and checkmark on the active mode.
 * Auto is the default and follows the system live. The stored value is
 * the mode, never the resolved theme.
 */

export type ThemeMode = "light" | "dark" | "auto";

const STORAGE_KEY = "virginia-broadband-map-theme";

const ICONS: Record<ThemeMode, string> = {
  light:
    '<svg viewBox="0 0 24 24" width="20" height="20" aria-hidden="true"><circle cx="12" cy="12" r="4" fill="none" stroke="currentColor" stroke-width="2"/><path d="M12 2v2M12 20v2M2 12h2M20 12h2M4.9 4.9l1.4 1.4M17.7 17.7l1.4 1.4M19.1 4.9l-1.4 1.4M6.3 17.7l-1.4 1.4" stroke="currentColor" stroke-width="2" stroke-linecap="round"/></svg>',
  dark: '<svg viewBox="0 0 24 24" width="20" height="20" aria-hidden="true"><path d="M20 13.5A8.5 8.5 0 1 1 10.5 4a7 7 0 0 0 9.5 9.5z" fill="none" stroke="currentColor" stroke-width="2" stroke-linejoin="round"/></svg>',
  auto: '<svg viewBox="0 0 24 24" width="20" height="20" aria-hidden="true"><circle cx="12" cy="12" r="8.5" fill="none" stroke="currentColor" stroke-width="2"/><path d="M12 3.5a8.5 8.5 0 0 1 0 17z" fill="currentColor"/></svg>',
};

export function storedMode(): ThemeMode {
  try {
    const value = window.localStorage.getItem(STORAGE_KEY);
    if (value === "light" || value === "dark" || value === "auto") return value;
  } catch {
    // Storage can be unavailable; Auto remains the default.
  }
  return "auto";
}

export function resolvedTheme(mode: ThemeMode): "light" | "dark" {
  if (mode !== "auto") return mode;
  return window.matchMedia("(prefers-color-scheme: dark)").matches
    ? "dark"
    : "light";
}

export function applyTheme(mode: ThemeMode): void {
  document.documentElement.dataset.theme = resolvedTheme(mode);
  document.documentElement.dataset.themeMode = mode;
}

export function initTheme(onChange: (mode: ThemeMode) => void): ThemeMode {
  let mode = storedMode();
  applyTheme(mode);
  const button = document.querySelector<HTMLButtonElement>("#theme-button");
  const menu = document.querySelector<HTMLDivElement>("#theme-menu");
  if (!button || !menu) return mode;

  const render = () => {
    button.innerHTML = ICONS[mode];
    button.setAttribute("aria-label", `Theme: ${mode}. Change theme`);
    menu.querySelectorAll<HTMLButtonElement>("[data-theme-mode]").forEach((item) => {
      const itemMode = item.dataset.themeMode as ThemeMode;
      item.innerHTML = `${ICONS[itemMode]}<span>${itemMode[0].toUpperCase()}${itemMode.slice(1)}</span>${
        itemMode === mode ? '<span class="theme-check" aria-hidden="true">✓</span>' : ""
      }`;
      item.setAttribute("aria-checked", String(itemMode === mode));
    });
  };
  render();

  button.addEventListener("click", () => {
    const open = menu.hidden;
    menu.hidden = !open;
    button.setAttribute("aria-expanded", String(open));
  });
  document.addEventListener("click", (event) => {
    if (!menu.hidden && !menu.contains(event.target as Node) && event.target !== button && !button.contains(event.target as Node)) {
      menu.hidden = true;
      button.setAttribute("aria-expanded", "false");
    }
  });
  menu.querySelectorAll<HTMLButtonElement>("[data-theme-mode]").forEach((item) => {
    item.addEventListener("click", () => {
      mode = item.dataset.themeMode as ThemeMode;
      try {
        window.localStorage.setItem(STORAGE_KEY, mode);
      } catch {
        // Non-fatal: the mode still applies for this session.
      }
      applyTheme(mode);
      render();
      menu.hidden = true;
      button.setAttribute("aria-expanded", "false");
      onChange(mode);
    });
  });
  window
    .matchMedia("(prefers-color-scheme: dark)")
    .addEventListener("change", () => {
      if (mode === "auto") {
        applyTheme(mode);
        onChange(mode);
      }
    });
  return mode;
}
