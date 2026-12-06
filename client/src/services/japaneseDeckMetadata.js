// Small eager catalog for deck marks and the starter disclosure. The card
// payload lives in japaneseDecks.js and is loaded only when adding a deck.
export const JAPANESE_PACK_METADATA = [
  { id: "ja-hiragana", name: "Hiragana", mark: "あ", description: "46 basic characters · start here", cardCount: 46 },
  { id: "ja-katakana", name: "Katakana", mark: "ア", description: "46 basic characters · loanwords", cardCount: 46 },
  { id: "ja-vocab", name: "N5 Vocabulary", mark: "言", description: "Everyday words and readings", cardCount: 71 },
  { id: "ja-kanji", name: "N5 Kanji", mark: "漢", description: "Core characters and common readings", cardCount: 47 },
  { id: "ja-grammar", name: "N5 Grammar", mark: "文", description: "Particles and essential patterns", cardCount: 20 },
];
