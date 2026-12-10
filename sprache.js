{
  const preferenceKey = "chrizzelabs-language";
  const links = [...document.querySelectorAll(".language-switch a[hreflang]")];

  for (const link of links) {
    const target = new URL(link.href);
    const keepPagePosition = () => {
      target.search = location.search;
      target.hash = location.hash;
      link.href = target.href;
    };
    keepPagePosition();
    window.addEventListener("hashchange", keepPagePosition);

    link.addEventListener("click", (event) => {
      if (event.button !== 0 || event.altKey || event.ctrlKey || event.metaKey || event.shiftKey) return;
      try {
        localStorage.setItem(preferenceKey, link.hreflang);
      } catch {
        // Navigation still works when browser storage is blocked.
      }
    });
  }

  // Only the bare site address negotiates language; explicit page URLs are authoritative.
  if (document.documentElement.hasAttribute("data-language-entry") &&
      location.pathname.endsWith("/") && !location.search && !location.hash) {
    let preference;
    try {
      preference = localStorage.getItem(preferenceKey);
    } catch {
      // Fall back to the browser language when storage is blocked.
    }

    if (preference !== "de" && preference !== "en") {
      const languages = navigator.languages?.length ? navigator.languages : [navigator.language];
      preference = languages.map(language => language.toLowerCase().split("-")[0])
        .find(language => language === "de" || language === "en");
    }

    const alternate = links.find(link => link.hreflang === preference);
    if (alternate && preference !== document.documentElement.lang) location.replace(alternate.href);
  }
}
