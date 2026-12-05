/**
 * How `screenshotDiff` captures and compares: the full-page baseline is
 * decoded once per attempt, and a region that lies inside the viewport is
 * taken from the viewport instead of the full page, with the same results.
 */

import type { Page } from '@playwright/test';
import { PNG } from 'pngjs';
import { test, expect } from './helpers/fixtures.js';
import { runFocusIndicatorCheck } from '../dist/playwright/index.js';

const PAGE = 'focus-indicator/visual-diff-scroll.html';
// The fixture's body is 4000px tall with no margin; compared regions are not.
const PAGE_HEIGHT = 4000;

test('screenshotDiff の基準の全ページの画像は 1 回の実測で 1 回だけデコードする', async ({
  browser,
  baseUrl,
}, testInfo) => {
  const decoded: { width: number; height: number }[] = [];
  const read = PNG.sync.read;
  PNG.sync.read = (buffer, options) => {
    const png = read(buffer, options);
    decoded.push({ width: png.width, height: png.height });
    return png;
  };
  let result;
  try {
    result = await runFocusIndicatorCheck({
      browser,
      targetUrl: `${baseUrl}/${PAGE}`,
      outputDir: testInfo.outputDir,
      screenshotDiff: true,
    });
  } finally {
    PNG.sync.read = read;
  }

  const compared = result.details.allElements.filter((e) => e.visualDiff);
  expect(compared).toHaveLength(6);
  const fullPage = decoded.filter((d) => d.height === PAGE_HEIGHT);
  expect(fullPage).toHaveLength(1);
  // One decode per compared region: the count above saw the check's decodes.
  expect(decoded).toHaveLength(compared.length + 1);
});

test('screenshotDiff は画面の中の要素も画面の外にかかる要素も、全ページから切り抜いたときと同じ差を出す', async ({
  browser,
  baseUrl,
}, testInfo) => {
  const captures: { fullPage: boolean; clip: boolean }[] = [];
  const result = await runFocusIndicatorCheck({
    createContext: async () => {
      const context = await browser.newContext();
      const newPage = context.newPage.bind(context);
      context.newPage = async () => {
        const page = await newPage();
        const screenshot = page.screenshot.bind(page);
        page.screenshot = (options?: Parameters<Page['screenshot']>[0]) => {
          captures.push({
            fullPage: options?.fullPage === true,
            clip: options?.clip !== undefined,
          });
          return screenshot(options);
        };
        return page;
      };
      return context;
    },
    targetUrl: `${baseUrl}/${PAGE}`,
    outputDir: testInfo.outputDir,
    screenshotDiff: true,
  });

  // The values a full-page capture of every region gave before regions were
  // taken from the viewport. The boxes have no text, so the pixels are exact.
  const bySelector = Object.fromEntries(
    result.details.allElements.map((e) => [
      e.selector,
      { hasFocusStyle: e.hasFocusStyle, visualDiff: e.visualDiff },
    ]),
  );
  const outline = { diffRatio: 1184 / 6496, width: 108, height: 48 };
  expect(bySelector).toEqual({
    // Partly under the fixed header: only the outline below it differs.
    '#under-header': {
      hasFocusStyle: true,
      visualDiff: {
        diffRatio: 512 / 6496,
        rect: { x: 96, y: 60, width: 108, height: 14 },
      },
    },
    '#no-cue': {
      hasFocusStyle: false,
      visualDiff: { diffRatio: 0, rect: null },
    },
    '#near': {
      hasFocusStyle: true,
      visualDiff: {
        diffRatio: outline.diffRatio,
        rect: { x: 96, y: 396, width: outline.width, height: outline.height },
      },
    },
    // Tab scrolls the page to it.
    '#far': {
      hasFocusStyle: true,
      visualDiff: {
        diffRatio: outline.diffRatio,
        rect: { x: 96, y: 1996, width: outline.width, height: outline.height },
      },
    },
    // Taller than the viewport, so its region is taken from the full page.
    // The outline (8864 px) and the fixed header, drawn where the page is
    // scrolled to and not in the baseline (6960 px, 480 of them outline).
    '#tall': {
      hasFocusStyle: true,
      visualDiff: {
        diffRatio: 15344 / 117856,
        rect: { x: 92, y: 2396, width: 116, height: 1008 },
      },
    },
    '#far-no-cue': {
      hasFocusStyle: false,
      visualDiff: { diffRatio: 0, rect: null },
    },
  });
  expect(
    result.details.focusObscuredIssues.map((i) => i.element.selector),
  ).toContain('#under-header');

  // Both ways of taking a region were used: the baseline, then the regions.
  expect(captures[0]).toEqual({ fullPage: true, clip: false });
  const regions = captures.slice(1);
  expect(regions.filter((c) => !c.fullPage)).toHaveLength(5);
  expect(regions.filter((c) => c.fullPage)).toEqual([
    { fullPage: true, clip: true },
  ]);
});
