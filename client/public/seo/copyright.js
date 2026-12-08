for (const element of document.querySelectorAll("[data-copyright-year]")) {
  const year = new Date().getFullYear();
  element.textContent = year > 2026 ? `2026–${year}` : "2026";
}
