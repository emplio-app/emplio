// Instagram's, Facebook's and other apps' own browsers, where ad clicks open: Google refuses to sign anyone in there
// (403 disallowed_useragent), so sign-in offers only the phone and email there
export const embeddedBrowser = () => typeof navigator !== "undefined" && /FBAN|FBAV|FB_IAB|Instagram|LinkedInApp|Line\//.test(navigator.userAgent);
