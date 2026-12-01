# ENCODE is asked of its clone first, and the Viewer is handed S3 links

The ENCODE Catalogue was searched only in the tables igv-data publishes, whose rows link to the ENCODE portal: `https://www.encodeproject.org/files/…/@@download/…`. Such a link is only a redirect to the file on S3, and AWS WAF sometimes blocks it, so a track the search offered would not load. There is now a private clone of the ENCODE portal's metadata behind a REST API, which gives each file's direct public S3 link, `s3_url`. So where the Worker has the clone's key:

- `search_catalogues` asks the clone for ENCODE's rows first. When the clone does not answer in 8 seconds, refuses or fails, or finds nothing, ENCODE's igv-data tables are searched as before. 4DN always comes from its table.
- A row's `url` is its `s3_url`. A file the snapshot has no S3 link for keeps the portal's link.
- `load_tracks` replaces every ENCODE portal file link with its S3 link before the Command is sent, in one request to the clone, whether the link came from a fallback search, an earlier Conversation or the person. A link that cannot be resolved goes as given.
- `query_encode`, a new tool, puts the clone's read-only SQL before the model, for the research a Catalogue search cannot do.

The key is the Worker secret `ENCODE_API_KEY`, and the clone's address the var `ENCODE_API_URL`. Without the key none of this happens: the Worker behaves as it did, and `query_encode` is not listed.

## Considered Options

- **Replace the tables with the clone.** Rejected: the clone is one private service, and a search must still be answered when it is down or a deployment has no key.
- **Resolve links in the Viewer.** Rejected: the key would have to reach the browser. The server holds it, and the Viewer is sent links it can fetch as they are.
- **Rename or reword the existing tools.** Rejected: the reply of `search_catalogues` reads the same whichever source answered, so the model needs to be told nothing new, and the pinned tool descriptions stay as they are.

## Consequences

- The clone is a snapshot, so it can lag the portal, and the igv-data tables are a snapshot of another date: the same search can give different counts and rows depending on which answered. Nothing in the reply says which did; the `url` shows it.
- The clone matches a filter against a field's whole value, ignoring case and punctuation, where the tables are matched word by word. The assay `ChIP-seq`, the tables' term, is asked of the clone as `TF ChIP-seq` or `Histone ChIP-seq`. Any other value the clone does not hold finds nothing there and falls back to the tables. Free text goes to the clone whole, as one run of characters, so several words that are not adjacent in a record also fall back.
- Rows from the clone carry its values: the biosample without the organism (`K562`, not `Homo sapiens K562`), the assay as `TF ChIP-seq`, and the lab by its portal name (`bradley-bernstein`). The count of ENCODE matches is the clone's `total`.
- The ENCODE tables are still fetched for every search, since the fallback needs them and they come with 4DN's.
- A search and a load each wait on the clone, for at most 8 seconds when it does not answer.
- `query_encode` is listed only with the key, so the tools a deployment offers depend on its secrets. `server/test/fixtures/tools.json` pins the list without the key.
- The deploy scripts report whether `ENCODE_API_KEY` is set and never generate it: it is the clone's to give.
