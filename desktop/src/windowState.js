'use strict';

const DEFAULT = { width: 1600, height: 1000 };

const overlap = (a, b) => Math.max(0, Math.min(a.x + a.width, b.x + b.width) - Math.max(a.x, b.x))
  * Math.max(0, Math.min(a.y + a.height, b.y + b.height) - Math.max(a.y, b.y));

const TITLE_BAR = 32;

/** Whether enough of the title bar is on this screen to grab and move the window. */
const reachable = (saved, area) => saved.y >= area.y && saved.y + TITLE_BAR <= area.y + area.height
  && Math.min(saved.x + saved.width, area.x + area.width) - Math.max(saved.x, area.x) >= Math.min(200, saved.width);

/**
 * Where to open. The last place, if its screen is still there; otherwise the main screen.
 * A first run fills a 1080p screen and leaves room around it on anything larger.
 */
function fitWindow(saved, screens, primary) {
  const usable = saved && ['x', 'y', 'width', 'height'].every((key) => Number.isFinite(saved[key]))
    && screens.some((area) => overlap(saved, area) > saved.width * saved.height * 0.25)
    && screens.some((area) => reachable(saved, area));
  if (usable) {
    const { x, y, width, height } = saved;
    return { bounds: { x, y, width, height }, maximized: saved.maximized === true };
  }
  const width = Math.min(Math.max(DEFAULT.width, Math.round(primary.width * 0.7)), primary.width);
  const height = Math.min(Math.max(DEFAULT.height, Math.round(primary.height * 0.8)), primary.height);
  const bounds = { x: primary.x + Math.round((primary.width - width) / 2), y: primary.y + Math.round((primary.height - height) / 2), width, height };
  return { bounds, maximized: primary.width <= 1920 };
}

module.exports = { fitWindow };
