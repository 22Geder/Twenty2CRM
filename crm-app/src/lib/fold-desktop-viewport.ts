/**
 * זיהוי והתאמת Viewport אוטומטית למכשירים מתקפלים (כגון Samsung Galaxy Z Fold) וטאבלטים.
 *
 * כאשר המכשיר פתוח (המסך הפנימי הרחב פעיל — הצלע הקצרה ב-CSS DIPs היא ~585–840px,
 * לעומת מסך חיצוני סגור או טלפון רגיל שבהם הצלע הקצרה <= 450px),
 * אנו מגדירים את רוחב ה-Viewport ל-1536px (רזולוציית מחשב שולחני מלאה ב-Windows)
 * עם initial-scale מותאם אישית לרוחב המסך הפעיל.
 *
 * כך כל נקודות השבירה של המחשב (md, lg, xl כולל פאנל אביגדור, ו-2xl כולל גריד 3 עמודות וסרגל 250px)
 * פועלות בדיוק של 1:1 כמו במחשב — גם בדפדפן וגם באפליקציית PWA מותקנת (Standalone).
 */

export const FOLD_DESKTOP_VIEWPORT_WIDTH = 1536
export const FOLD_UNFOLDED_MIN_SHORT_SIDE = 520

export const DEFAULT_MOBILE_VIEWPORT_CONTENT =
  "width=device-width, initial-scale=1, minimum-scale=1, maximum-scale=5, user-scalable=yes, viewport-fit=cover"

export interface FoldViewportMetrics {
  screenWidth: number
  screenHeight: number
  isLandscape: boolean
  isTouchOrMobileDevice: boolean
  hasMultiViewportSegments?: boolean
  isContinuousFoldPosture?: boolean
}

export interface FoldViewportDecision {
  isFoldDesktop: boolean
  viewportContent: string
  dipWidth: number
  scale: number
}

export function computeFoldViewportDecision(
  metrics: FoldViewportMetrics
): FoldViewportDecision {
  const sw = Number.isFinite(metrics.screenWidth) ? metrics.screenWidth : 0
  const sh = Number.isFinite(metrics.screenHeight) ? metrics.screenHeight : 0

  if (sw <= 0 || sh <= 0 || !metrics.isTouchOrMobileDevice) {
    return {
      isFoldDesktop: false,
      viewportContent: DEFAULT_MOBILE_VIEWPORT_CONTENT,
      dipWidth: sw,
      scale: 1,
    }
  }

  const shortSide = Math.min(sw, sh)
  const longSide = Math.max(sw, sh)
  const dipWidth = metrics.isLandscape ? longSide : shortSide

  const isUnfoldedScreen =
    shortSide >= FOLD_UNFOLDED_MIN_SHORT_SIDE ||
    Boolean(metrics.hasMultiViewportSegments)

  // אם המסך כבר רחב מ-1536px טבעית (למשל מחשב/מסך חיצוני DeX), אין צורך בהקטנת scale
  if (!isUnfoldedScreen || dipWidth >= FOLD_DESKTOP_VIEWPORT_WIDTH) {
    return {
      isFoldDesktop: false,
      viewportContent: DEFAULT_MOBILE_VIEWPORT_CONTENT,
      dipWidth,
      scale: 1,
    }
  }

  const rawScale = dipWidth / FOLD_DESKTOP_VIEWPORT_WIDTH
  const clampedScale = Math.max(0.25, Math.min(1, Number(rawScale.toFixed(4))))

  return {
    isFoldDesktop: true,
    viewportContent: `width=${FOLD_DESKTOP_VIEWPORT_WIDTH}, initial-scale=${clampedScale}, minimum-scale=0.25, maximum-scale=5, user-scalable=yes, viewport-fit=cover`,
    dipWidth,
    scale: clampedScale,
  }
}

export function readBrowserFoldMetrics(win: Window): FoldViewportMetrics {
  const sw = win.screen?.width || win.innerWidth || 0
  const sh = win.screen?.height || win.innerHeight || 0

  const isLandscape = win.matchMedia
    ? win.matchMedia("(orientation: landscape)").matches
    : sw > sh

  const ua = win.navigator?.userAgent || ""
  const hasCoarsePointer = win.matchMedia
    ? win.matchMedia("(pointer: coarse)").matches
    : false
  const isTouchOrMobileDevice =
    hasCoarsePointer ||
    /Android|webOS|iPhone|iPad|iPod|Mobile|Tablet|SamsungBrowser/i.test(ua)

  const hasMultiViewportSegments = win.matchMedia
    ? win.matchMedia("(horizontal-viewport-segments: 2)").matches ||
      win.matchMedia("(vertical-viewport-segments: 2)").matches
    : false

  const postureType = (
    win.navigator as Navigator & { devicePosture?: { type?: string } }
  )?.devicePosture?.type
  const isContinuousFoldPosture = postureType === "continuous"

  return {
    screenWidth: sw,
    screenHeight: sh,
    isLandscape,
    isTouchOrMobileDevice,
    hasMultiViewportSegments,
    isContinuousFoldPosture,
  }
}

/**
 * סקריפט סינכרוני ל-<head> שרץ לפני הציור הראשון (Pre-paint),
 * כדי שפתיחת האפליקציה על Galaxy Fold פתוח תציג מיד תצוגת מחשב ללא הבהוב מובייל.
 */
export const FOLD_VIEWPORT_BOOTSTRAP_SCRIPT = `
(function() {
  try {
    var DESKTOP_W = ${FOLD_DESKTOP_VIEWPORT_WIDTH};
    var MIN_SHORT = ${FOLD_UNFOLDED_MIN_SHORT_SIDE};
    var MOBILE_CONTENT = "${DEFAULT_MOBILE_VIEWPORT_CONTENT}";

    function applyFoldViewport() {
      var sw = (window.screen && window.screen.width) || window.innerWidth || 0;
      var sh = (window.screen && window.screen.height) || window.innerHeight || 0;
      if (sw <= 0 || sh <= 0) return;

      var isLandscape = window.matchMedia ? window.matchMedia('(orientation: landscape)').matches : sw > sh;
      var hasCoarse = window.matchMedia ? window.matchMedia('(pointer: coarse)').matches : false;
      var ua = (navigator && navigator.userAgent) || '';
      var isTouchOrMobile = hasCoarse || /Android|webOS|iPhone|iPad|iPod|Mobile|Tablet|SamsungBrowser/i.test(ua);
      if (!isTouchOrMobile) return;

      var hasSegments = window.matchMedia
        ? (window.matchMedia('(horizontal-viewport-segments: 2)').matches || window.matchMedia('(vertical-viewport-segments: 2)').matches)
        : false;

      var shortSide = Math.min(sw, sh);
      var longSide = Math.max(sw, sh);
      var dipW = isLandscape ? longSide : shortSide;
      var isFoldDesktop = (shortSide >= MIN_SHORT || hasSegments) && dipW < DESKTOP_W;

      var targetContent = MOBILE_CONTENT;
      if (isFoldDesktop) {
        var scale = Math.max(0.25, Math.min(1, Math.round((dipW / DESKTOP_W) * 10000) / 10000));
        targetContent = 'width=' + DESKTOP_W + ', initial-scale=' + scale + ', minimum-scale=0.25, maximum-scale=5, user-scalable=yes, viewport-fit=cover';
        document.documentElement.setAttribute('data-fold-desktop', 'true');
      } else {
        document.documentElement.removeAttribute('data-fold-desktop');
      }

      var metas = document.querySelectorAll('meta[name="viewport"]');
      if (metas.length === 0 && document.readyState !== 'loading' && document.head) {
        var created = document.createElement('meta');
        created.setAttribute('name', 'viewport');
        created.setAttribute('content', targetContent);
        document.head.appendChild(created);
        return;
      }
      for (var i = 0; i < metas.length; i++) {
        if (metas[i].getAttribute('content') !== targetContent) {
          metas[i].setAttribute('content', targetContent);
        }
      }
    }

    applyFoldViewport();

    if (typeof MutationObserver !== 'undefined' && document.head) {
      var bootObserver = new MutationObserver(function() {
        applyFoldViewport();
      });
      bootObserver.observe(document.head, {
        childList: true,
        subtree: true,
        attributes: true,
        attributeFilter: ['content'],
      });
      window.addEventListener('load', function() {
        bootObserver.disconnect();
      }, { once: true });
    }
  } catch (e) {}
})();
`
