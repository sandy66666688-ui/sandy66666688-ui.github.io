// Plays the opening demo (opening-demo.js) when the app is opened.
// 2026-10-22: "先架在点击 APP 图标之后，以后正式位置应该在下载安装后首次点击出现". For now it plays on EVERY launch of the real macOS app (the demo has a 跳过 button and
// Esc). The final place is the first launch after the app is downloaded and installed; that needs a flag that survives launches, and this window's web data does not
// (WKWebsiteDataStore.nonPersistent): the flag has to be one of the keys the native storage bridge allows (desktop-bridge.js legacyKeys and CloudSupport.swift legacyKeys).
// Until then there are exactly two modes:
//   'always' — play (the real macOS app), 'off' — never (a browser tab, the browser tests, the native self-test and smoke test).
// To override: set window.ATA_ONBOARDING = 'always' | 'off' before this script, or open the page with ?onboarding=1 / ?onboarding=0 (handy to look at it in the dev server).
(function (root, factory) {
  const api = factory(root);
  if (typeof module === 'object' && module.exports) module.exports = api;
  else root.ATAOnboardingLaunch = api;
  if (root.document) api.start();
})(typeof window !== 'undefined' ? window : globalThis, function (root) {
  let started = null;

  function decide(scope = root) {
    const asked = scope.ATA_ONBOARDING;
    if (asked === 'always' || asked === 'off') return asked;
    let query = '';
    try { query = new URLSearchParams(scope.location?.search || '').get('onboarding') || ''; } catch { query = ''; }
    if (query === '1') return 'always';
    if (query === '0') return 'off';
    const native = scope.ATA_NATIVE;
    return native && native.platform === 'macOS' && native.isTest !== true ? 'always' : 'off';
  }

  // Plays it once per page load. The sign-in gate and the app are already mounted underneath (the demo's layer is above the gate's); the demo does not hold the page behind it
  // as inert: app.js makes the app shell inert until the account is restored and lets it go again by itself, and a hold taken before that would put it back inert for good.
  function start(scope = root) {
    if (started) return started;
    if (decide(scope) !== 'always' || !scope.ATAOpeningDemo) return null;
    // (a demo that fails must never keep the app from opening)
    try { started = scope.ATAOpeningDemo.play({ holdBackground: false }); }
    catch (error) { scope.console?.error?.('开场演示没能播放：', error); return null; }
    return started;
  }

  return { decide, start };
});
