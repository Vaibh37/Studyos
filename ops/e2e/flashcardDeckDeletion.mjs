import assert from "node:assert/strict";

// Exercise the real confirmation in two tabs sharing guest storage or an
// authenticated account. The stale confirmation names only the cards it saw.
export async function flashcardDeckDeletionJourney({ context, page: first, WEB, guest = false }) {
  const second = await context.newPage();
  const button = (page, name) => page.getByRole("button", { name, exact: true });
  const visible = locator => locator.waitFor({ state: "visible" });
  const name = "Deck deletion conflict fixture";
  const openLibrary = async page => {
    await page.goto(WEB + "/app/flashcards", { waitUntil: "domcontentloaded" });
    await visible(page.getByRole("heading", { name: "Flashcards", exact: true }));
  };
  const addCard = async (page, front) => {
    await button(page, "Add card").click();
    await page.getByRole("textbox", { name: "Front", exact: true }).fill(front);
    await page.getByRole("textbox", { name: "Answer", exact: true }).fill("Answer");
    await button(page, "Save").click();
    await visible(page.locator(".fc-card-row").getByText(front, { exact: true }));
  };
  try {
    await openLibrary(first);
    await button(first, "New deck").click();
    await first.getByRole("textbox", { name: "Deck name", exact: true }).fill(name);
    await button(first, "Save").click();
    await visible(first.getByRole("heading", { name, exact: true }));
    await addCard(first, "Original card");
    await button(first, "Delete deck").click();
    const dialog = first.getByRole("dialog", { name: "Delete deck?", exact: true });
    await visible(dialog.getByText(/including its 1 cards/));

    await openLibrary(second);
    await second.locator(".fc-deck-main").filter({ hasText: name }).click();
    await addCard(second, "Card added from another tab");
    await button(dialog, "Delete").click();
    const conflict = dialog.getByRole("alert");
    const library = first.getByRole("heading", { name: "Flashcards", exact: true });
    await visible(conflict.or(library));
    assert(await conflict.isVisible(), "The stale confirmation deleted the newer deck");
    assert.match(await conflict.textContent(), /changed on another device/);
    assert(await button(dialog, "Delete").isDisabled(), "A stale confirmation must not be retried");
    await button(dialog, "Refresh deck").click();
    await visible(first.locator(".fc-card-row").getByText("Card added from another tab", { exact: true }));
    assert.equal(await first.locator(".fc-card-row").count(), 2);
    await button(first, "Delete deck").click();
    await visible(dialog.getByText(/including its 2 cards/));
    await button(dialog, "Delete").click();
    await visible(first.getByRole("heading", { name: "Flashcards", exact: true }));
    assert.equal(await first.locator(".fc-deck-main").filter({ hasText: name }).count(), 0);
    // The second tab still shows the deleted deck. A retry finds it
    // missing and returns safely to the current library.
    await button(second, "Delete deck").click();
    await button(second.getByRole("dialog", { name: "Delete deck?", exact: true }), "Delete").click();
    await visible(second.getByRole("heading", { name: "Flashcards", exact: true }));
    await second.waitForFunction(() => {
      const button = [...document.querySelectorAll("button")].find(b => b.textContent.trim() === "New deck");
      return button && !button.disabled;
    });
    assert.equal(await second.locator(".fc-deck-main").filter({ hasText: name }).count(), 0);
    console.log("PASS " + (guest ? "guest" : "signed-in") + " stale deck deletion rejects newer cards and requires fresh confirmation");
  } finally { await second.close(); }
}
