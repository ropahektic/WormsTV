import fs from "node:fs";
import path from "node:path";
import { fileURLToPath } from "node:url";

import OBSWebSocket from "obs-websocket-js";
import { getOverlayHttpPort, setMatchOverlayState } from "./overlay-http.js";

const __obsDir = path.dirname(fileURLToPath(import.meta.url));

/**
 * @param {{ host: string; port: number; password: string; canvasUuid?: string }} obsCfg
 */
export async function connectObs(obsCfg) {
  const obs = new OBSWebSocket();
  const url = `ws://${obsCfg.host}:${obsCfg.port}`;
  // Omit identification overrides so Hello's negotiated rpcVersion is used (fixes some 4009 setups).
  await obs.connect(url, obsCfg.password);
  return obs;
}

/**
 * OBS 32+ can scope inputs to a canvas — pass OBS_CANVAS_UUID when required.
 * @param {{ canvasUuid?: string }} obsCfg
 */
export function obsCanvasFields(obsCfg) {
  return obsCfg.canvasUuid ? { canvasUuid: obsCfg.canvasUuid } : {};
}

/** @param {string | undefined | null} inputName */
export function isActiveObsTextInputName(inputName) {
  const s = String(inputName ?? "")
    .trim()
    .toLowerCase();
  return Boolean(s && s !== "-" && s !== "none" && s !== "off" && s !== "0");
}

function readBrowserOverlayCssFile() {
  try {
    return fs.readFileSync(
      path.join(__obsDir, "..", "obs", "browser-overlay-custom.css"),
      "utf8",
    );
  } catch {
    return "";
  }
}

/**
 * Point the OBS Browser source at the local overlay HTTP server and inject Custom CSS.
 * Creates the source on the current PROGRAM scene if it does not exist.
 *
 * @param {import("obs-websocket-js").default} obs
 * @param {{ host: string; port: number; password: string; canvasUuid?: string }} obsCfg
 * @param {string} inputName
 * @param {number} httpPort bound overlay port (`getOverlayHttpPort()`).
 * @param {{ cacheBust?: boolean }} [opts] set `cacheBust` so OBS CEF reloads (avoids blank sources after director restart).
 */
export async function syncObsBrowserOverlay(
  obs,
  obsCfg,
  inputName,
  httpPort,
  opts = {},
) {
  if (!inputName?.trim() || !Number.isFinite(httpPort) || httpPort <= 0) return;

  const base = `http://127.0.0.1:${httpPort}/`;
  const url = opts.cacheBust ? `${base}?wormstv=${Date.now()}` : base;
  const css = readBrowserOverlayCssFile().trim();

  /** @type {Record<string, unknown> | null} */
  let cur = null;
  try {
    cur = await obs.call("GetInputSettings", {
      inputName,
      ...obsCanvasFields(obsCfg),
    });
  } catch {
    cur = null;
  }

  if (!cur) {
    try {
      const defaults = await obs.call("GetInputDefaultSettings", {
        inputKind: "browser_source",
      });
      const def = /** @type {Record<string, unknown>} */ (
        defaults.defaultInputSettings ?? {}
      );
      const prog = await obs.call("GetCurrentProgramScene");
      const sceneName = prog.sceneName ?? prog.currentProgramSceneName;
      if (!sceneName) {
        console.warn(
          `Browser overlay: no PROGRAM scene — add a Browser source in OBS with URL:\n  ${url}`,
        );
        return;
      }
      const w = Number(def.width) > 0 ? Number(def.width) : 1200;
      const h = Number(def.height) > 0 ? Number(def.height) : 220;
      await obs.call("CreateInput", {
        sceneName,
        inputName,
        inputKind: "browser_source",
        inputSettings: {
          ...def,
          url,
          width: w,
          height: h,
          shutdown: false,
          ...(css ? { css } : {}),
        },
        sceneItemEnabled: true,
        ...obsCanvasFields(obsCfg),
      });
      console.error(
        `\nCreated Browser source "${inputName}" on PROGRAM scene (coloured match line).\n  URL: ${url}\n  Adjust position/size in OBS if needed.\n`,
      );
    } catch (e) {
      console.warn(
        `Browser overlay: could not create "${inputName}":`,
        /** @type {{ message?: string }} */ (e)?.message ?? e,
        `\nAdd a Browser source manually — URL: ${url}`,
      );
    }
    return;
  }

  const kind = String(cur.inputKind ?? "");
  if (kind && !/browser/i.test(kind)) {
    console.warn(
      `OBS_INPUT_BROWSER "${inputName}" is type "${kind}" — coloured overlay needs a Browser source (or rename / set OBS_INPUT_BROWSER=- to skip).`,
    );
    return;
  }

  try {
    await obs.call("SetInputSettings", {
      inputName,
      inputSettings: {
        .../** @type {Record<string, unknown>} */ ((cur.inputSettings) ?? {}),
        url,
        /** Keep CEF alive when the source is not on the active scene (avoids stale black frames in some setups). */
        shutdown: false,
        ...(css ? { css } : {}),
      },
      ...obsCanvasFields(obsCfg),
    });

    const st =
      /** @type {{ inputSettings?: { width?: number; height?: number } } | null} */ (
        cur
      )?.inputSettings;
    const w = Number(st?.width ?? 0);
    const h = Number(st?.height ?? 0);
    if (w > 0 && h > 0 && (w < 64 || h < 32)) {
      console.warn(
        `[obs] Browser source "${inputName}" is very small (${w}×${h} px) — enlarge the source in OBS if the overlay is invisible.`,
      );
    }
  } catch (e) {
    console.warn(
      "Browser overlay: SetInputSettings failed:",
      /** @type {{ message?: string }} */ (e)?.message ?? e,
    );
  }
}

/**
 * Call once after OBS WebSocket connects: push the live overlay URL (and cache-bust) before the first replay.
 * The in-game browser at 127.0.0.1 can work while OBS CEF was still on an old port or a dead cached page.
 *
 * @param {{ obsInputs: { browser?: string }; overlay?: { enabled?: boolean } }} cfg
 * @param {import("obs-websocket-js").default} obs
 */
export async function syncObsBrowserOverlaySessionStart(cfg, obs) {
  if (!cfg.overlay?.enabled || !cfg.obsInputs?.browser?.trim()) return;
  const port = getOverlayHttpPort();
  if (port == null) {
    console.warn(
      "[obs] Match overlay HTTP is not running — cannot point the OBS Browser source. Check that overlay HTTP started (no OVERLAY_HTTP_DISABLE).",
    );
    return;
  }
  await syncObsBrowserOverlay(obs, cfg.obs, cfg.obsInputs.browser, port, {
    cacheBust: true,
  });
  console.error(
    `[obs] Refreshed Browser source "${cfg.obsInputs.browser}" → http://127.0.0.1:${port}/ (session bootstrap; CEF cache-bust)`,
  );
}

/**
 * @param {import("obs-websocket-js").default} obs
 * @param {{ canvasUuid?: string }} obsCfg
 * @param {string} inputName
 * @param {string} text
 */
export async function setTextInput(obs, obsCfg, inputName, text) {
  if (!isActiveObsTextInputName(inputName)) return;
  await obs.call("SetInputSettings", {
    inputName,
    inputSettings: { text },
    ...obsCanvasFields(obsCfg),
  });
}

/**
 * @param {import("obs-websocket-js").default} obs
 * @param {{ canvasUuid?: string }} obsCfg
 * @param {{ context: string; match?: string; result?: string; browser?: string }} inputs
 * @param {{ context: string; match: string; result: string; matchDuel?: { prefix: string; left: { text: string; color: string }; right: { text: string; color: string } } }} text
 * @param {boolean} [overlayHttpEnabled]
 */
export async function applyOverlay(
  obs,
  obsCfg,
  inputs,
  text,
  overlayHttpEnabled = true,
) {
  await Promise.all([
    setTextInput(obs, obsCfg, inputs.context, text.context),
    setTextInput(obs, obsCfg, inputs.match, text.match),
    setTextInput(obs, obsCfg, inputs.result, text.result),
  ]);
  if (overlayHttpEnabled) {
    setMatchOverlayState(text.matchDuel ?? null, text.match);
    const port = getOverlayHttpPort();
    if (port != null && inputs.browser) {
      await syncObsBrowserOverlay(obs, obsCfg, inputs.browser, port);
    }
  }
}
