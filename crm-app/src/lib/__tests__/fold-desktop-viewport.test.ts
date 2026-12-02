import { describe, expect, it } from "vitest"
import fs from "node:fs"
import path from "node:path"
import {
  computeFoldViewportDecision,
  DEFAULT_MOBILE_VIEWPORT_CONTENT,
  FOLD_DESKTOP_VIEWPORT_WIDTH,
  FOLD_VIEWPORT_BOOTSTRAP_SCRIPT,
} from "../fold-desktop-viewport"

describe("fold-desktop-viewport", () => {
  it("keeps mobile viewport when Galaxy Fold is closed (cover display portrait & landscape)", () => {
    const foldedPortrait = computeFoldViewportDecision({
      screenWidth: 384,
      screenHeight: 854,
      isLandscape: false,
      isTouchOrMobileDevice: true,
    })
    expect(foldedPortrait.isFoldDesktop).toBe(false)
    expect(foldedPortrait.viewportContent).toBe(DEFAULT_MOBILE_VIEWPORT_CONTENT)

    const foldedLandscape = computeFoldViewportDecision({
      screenWidth: 854,
      screenHeight: 384,
      isLandscape: true,
      isTouchOrMobileDevice: true,
    })
    expect(foldedLandscape.isFoldDesktop).toBe(false)
    expect(foldedLandscape.viewportContent).toBe(DEFAULT_MOBILE_VIEWPORT_CONTENT)
  })

  it("keeps mobile viewport on large standard smartphones (e.g. Galaxy S Ultra / iPhone Pro Max)", () => {
    const phone = computeFoldViewportDecision({
      screenWidth: 440,
      screenHeight: 956,
      isLandscape: false,
      isTouchOrMobileDevice: true,
    })
    expect(phone.isFoldDesktop).toBe(false)
    expect(phone.viewportContent).toBe(DEFAULT_MOBILE_VIEWPORT_CONTENT)
  })

  it("switches to full 1536px desktop viewport when Galaxy Fold 8 is unfolded (portrait)", () => {
    const unfoldedPortrait = computeFoldViewportDecision({
      screenWidth: 744,
      screenHeight: 840,
      isLandscape: false,
      isTouchOrMobileDevice: true,
    })
    expect(unfoldedPortrait.isFoldDesktop).toBe(true)
    expect(unfoldedPortrait.dipWidth).toBe(744)
    expect(unfoldedPortrait.scale).toBeCloseTo(744 / FOLD_DESKTOP_VIEWPORT_WIDTH, 4)
    expect(unfoldedPortrait.viewportContent).toContain(`width=${FOLD_DESKTOP_VIEWPORT_WIDTH}`)
    expect(unfoldedPortrait.viewportContent).toContain(`initial-scale=${unfoldedPortrait.scale}`)
  })

  it("switches to full 1536px desktop viewport with wider scale when Galaxy Fold 8 is unfolded (landscape)", () => {
    const unfoldedLandscape = computeFoldViewportDecision({
      screenWidth: 744,
      screenHeight: 840,
      isLandscape: true,
      isTouchOrMobileDevice: true,
    })
    expect(unfoldedLandscape.isFoldDesktop).toBe(true)
    expect(unfoldedLandscape.dipWidth).toBe(840)
    expect(unfoldedLandscape.scale).toBeCloseTo(840 / FOLD_DESKTOP_VIEWPORT_WIDTH, 4)
    expect(unfoldedLandscape.scale).toBeGreaterThan(0.5)
  })

  it("supports unfolded Galaxy Fold even when Android display zoom is set to larger UI (~585px short side)", () => {
    const zoomedUnfolded = computeFoldViewportDecision({
      screenWidth: 585,
      screenHeight: 680,
      isLandscape: false,
      isTouchOrMobileDevice: true,
    })
    expect(zoomedUnfolded.isFoldDesktop).toBe(true)
    expect(zoomedUnfolded.viewportContent).toContain(`width=${FOLD_DESKTOP_VIEWPORT_WIDTH}`)
  })

  it("does not override native desktop monitors or DeX displays >= 1536px", () => {
    const desktopPc = computeFoldViewportDecision({
      screenWidth: 1920,
      screenHeight: 1080,
      isLandscape: true,
      isTouchOrMobileDevice: false,
    })
    expect(desktopPc.isFoldDesktop).toBe(false)

    const largeTouchMonitor = computeFoldViewportDecision({
      screenWidth: 1920,
      screenHeight: 1080,
      isLandscape: true,
      isTouchOrMobileDevice: true,
    })
    expect(largeTouchMonitor.isFoldDesktop).toBe(false)
  })

  it("embeds matching constants into the pre-paint head bootstrap script", () => {
    expect(FOLD_VIEWPORT_BOOTSTRAP_SCRIPT).toContain(String(FOLD_DESKTOP_VIEWPORT_WIDTH))
    expect(FOLD_VIEWPORT_BOOTSTRAP_SCRIPT).toContain("data-fold-desktop")
  })

  it("bootstrap script updates existing <meta name='viewport'> and sets data-fold-desktop when unfolded", () => {
    let metaContent = DEFAULT_MOBILE_VIEWPORT_CONTENT
    const htmlAttrs = new Map<string, string>()

    const mockMeta = {
      getAttribute: (name: string) => (name === "content" ? metaContent : "viewport"),
      setAttribute: (name: string, val: string) => {
        if (name === "content") metaContent = val
      },
    }

    const mockWin = {
      screen: { width: 744, height: 840 },
      innerWidth: 744,
      innerHeight: 840,
      matchMedia: (q: string) => ({
        matches: q === "(pointer: coarse)",
      }),
      addEventListener: () => {},
    }

    const mockDoc = {
      readyState: "loading",
      head: {},
      documentElement: {
        setAttribute: (k: string, v: string) => htmlAttrs.set(k, v),
        removeAttribute: (k: string) => htmlAttrs.delete(k),
      },
      querySelectorAll: (sel: string) =>
        sel === 'meta[name="viewport"]' ? [mockMeta] : [],
    }

    const runBootstrap = new Function(
      "window",
      "document",
      "navigator",
      "MutationObserver",
      FOLD_VIEWPORT_BOOTSTRAP_SCRIPT
    )
    runBootstrap(
      mockWin,
      mockDoc,
      { userAgent: "Mozilla/5.0 (Linux; Android 16; SM-F976B) Chrome/136.0" },
      undefined
    )

    expect(htmlAttrs.get("data-fold-desktop")).toBe("true")
    expect(metaContent).toContain(`width=${FOLD_DESKTOP_VIEWPORT_WIDTH}`)
    expect(metaContent).toContain("initial-scale=0.4844")
  })

  it("sets PWA manifest start_url to /dashboard so Home Screen installs launch the real CRM", () => {
    const manifestPath = path.resolve(__dirname, "../../../public/manifest.json")
    const manifest = JSON.parse(fs.readFileSync(manifestPath, "utf8"))
    expect(manifest.start_url).toBe("/dashboard")
    expect(manifest.display).toBe("standalone")
  })
})
