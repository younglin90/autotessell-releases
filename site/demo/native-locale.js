"use strict";

(() => {
  const requested = new URLSearchParams(location.search).get("lang");
  const language = requested === "en" || requested === "ko"
    ? requested : window.autotessell?.language === "en" ? "en" : "ko";
  const text = value => language === "en" && Object.hasOwn(window.NativeEnglish, value)
    ? window.NativeEnglish[value]
    : value;

  function message(parts, ...values) {
    const key = parts.map((part, i) => part + (i < values.length ? `{${i}}` : "")).join("");
    if (language === "ko") return parts.reduce((out, part, i) => out + part + (i < values.length ? values[i] : ""), "");
    return text(key).replace(/\{(\d+)\}/g, (_, index) => String(values[Number(index)]));
  }

  function error(value, fallback = "") {
    if (!value) return fallback;
    const detail = typeof value === "string" ? value : JSON.stringify(value);
    const translated = text(detail);
    if (language === "en" && /[가-힣]/.test(translated)) {
      console.warn("AutoTessell backend diagnostic", detail);
      return fallback ? `The request was rejected (${fallback}). See the developer console for details.`
        : "The native mesher rejected the request. See the developer console for details.";
    }
    return translated;
  }

  window.NativeLocale = Object.freeze({ language, text, message, error });
  document.documentElement.lang = language;
  if (language !== "en") return;

  const walker = document.createTreeWalker(document.body, NodeFilter.SHOW_TEXT);
  while (walker.nextNode()) {
    const node = walker.currentNode;
    if (node.parentElement?.closest("script, style")) continue;
    const value = node.nodeValue.trim();
    if (value) node.nodeValue = node.nodeValue.replace(value, () => text(value));
  }
  for (const element of document.querySelectorAll("[title], [aria-label], [placeholder], optgroup[label]")) {
    for (const name of ["title", "aria-label", "placeholder", "label"]) {
      if (element.hasAttribute(name)) element.setAttribute(name, text(element.getAttribute(name)));
    }
  }
})();
