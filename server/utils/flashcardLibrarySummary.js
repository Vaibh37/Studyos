// Keep this aggregation in sync with summarizeDeck() in flashcardCore.mjs.
// Calculate counts in MongoDB so a library read returns one summary per deck,
// not the stage and due date of every card. No persisted counters to drift.
function flashcardLibraryPipeline(userId, now = Date.now()) {
  return [
    { $match: { userId } },
    { $sort: { createdAt: 1 } },
    { $project: {
      _id: "$deckId",
      name: 1,
      language: { $ifNull: ["$language", ""] },
      revision: 1,
      createdAt: 1,
      updatedAt: 1,
      stats: {
        $reduce: {
          input: { $ifNull: ["$cards", []] },
          initialValue: { total: 0, new: 0, due: 0, learned: 0, studied: 0, nextDue: null },
          in: {
            $let: {
              vars: {
                isNew: { $eq: ["$$this.stage", "new"] },
                isDue: { $lte: ["$$this.dueAt", now] },
              },
              in: {
                total: { $add: ["$$value.total", 1] },
                new: { $add: ["$$value.new", { $cond: ["$$isNew", 1, 0] }] },
                due: { $add: ["$$value.due", { $cond: [{ $and: [{ $not: ["$$isNew"] }, "$$isDue"] }, 1, 0] }] },
                learned: { $add: ["$$value.learned", { $cond: [{ $eq: ["$$this.stage", "review"] }, 1, 0] }] },
                studied: { $add: ["$$value.studied", { $cond: ["$$isNew", 0, 1] }] },
                nextDue: {
                  $cond: [
                    { $and: [
                      { $not: ["$$isNew"] },
                      { $not: ["$$isDue"] },
                      { $or: [{ $eq: ["$$value.nextDue", null] }, { $lt: ["$$this.dueAt", "$$value.nextDue"] }] },
                    ] },
                    "$$this.dueAt",
                    "$$value.nextDue",
                  ],
                },
              },
            },
          },
        },
      },
    } },
  ];
}

module.exports = { flashcardLibraryPipeline };
