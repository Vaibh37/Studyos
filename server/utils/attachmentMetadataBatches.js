const HEAD_CONCURRENCY = 3;

// After upload grants have been checked, overlap a small number of read-only
// R2 HEAD requests. Yield results in input order so validation keeps the same
// error precedence. A caller returning on a failure stops subsequent waves.
async function* attachmentMetadataBatches(attachments, getMetadata) {
  for (let offset = 0; offset < attachments.length; offset += HEAD_CONCURRENCY) {
    const batch = attachments.slice(offset, offset + HEAD_CONCURRENCY);
    const results = await Promise.allSettled(batch.map(async attachment => getMetadata(attachment.storageKey)));
    for (let index = 0; index < batch.length; index++) {
      yield { requested: batch[index], result: results[index] };
    }
  }
}

module.exports = { attachmentMetadataBatches };
