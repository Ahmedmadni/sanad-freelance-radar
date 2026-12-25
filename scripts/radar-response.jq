# Run with jq -se -f: a single JSON response, never a stream.
# Canonical v2 is digest-only. Unversioned deployments before 5b35975
# appended one daily-article row; recognize only that exact legacy shape.
def count_value: type == "number" and . >= 0 and floor == .;
def digest_slot: type == "string" and test("^[0-9]{4}-[0-9]{2}-[0-9]{2}-(morning|evening)$");
def article_slot: type == "string" and test("^[0-9]{4}-[0-9]{2}-[0-9]{2}-article$");
def article_status: . == "sent" or . == "already-handled" or . == "not-due" or . == "not-started" or . == "failed";
def legacy_article:
  type == "object" and (keys == ["article_status","slot","status"]) and
  .status == "daily-article" and (.slot | article_slot) and (.article_status | article_status);
def digest($version):
  type == "object" and
  (.status == "sent" or .status == "already-handled" or .status == "in-progress" or ($version == 2 and .status == "no-opportunities")) and
  (.discovered | count_value) and (.sources_ok | count_value) and (.sources_failed | count_value) and
  (
    if .skipped_collection == true then
      (.status == "already-handled" or .status == "in-progress") and (.checked_slots | count_value and . > 0) and
      .discovered == 0 and .sources_ok == 0 and .sources_failed == 0
    elif .skipped_collection == false then
      (.slot | digest_slot) and .sources_ok > 0
    else false end
  ) and
  (if $version == 2 then
    (.article_status | article_status) and (.article_slot | article_slot) and
    (if .status == "sent" then (.opportunities | count_value and . > 0) and (.telegram_messages | count_value and . > 0)
     elif .status == "no-opportunities" then .opportunities == 0 and .telegram_messages == 0 and .sources_ok > 0 and .skipped_collection == false
     else true end)
   else
    (if has("article_status") or has("article_slot") then
       (.article_status | article_status) and (.article_slot | article_slot)
     else true end)
   end);
if length != 1 or (.[0] | type != "object") then error("expected one JSON object") else .[0] end
| if (.owner_count != 1) then error("expected exactly one enabled owner") else . end
| if (.timestamp | type != "string" or length == 0) then error("missing timestamp") else . end
| if (.results | type != "array" or length == 0) then error("missing digest results") else . end
| (if has("contract_version") then .contract_version else 1 end) as $version
| if ($version != 1 and $version != 2) then error("unknown contract version") else . end
| .results as $rows
| [$rows[] | select(type == "object" and .status == "daily-article")] as $articles
| if ($articles | length) > 0 then
    if $version != 1 or ($articles | length) != 1 or
      ($articles[0] | legacy_article | not) or ($rows[-1] != $articles[0]) then
      error("invalid legacy article metadata")
    else .results = $rows[:-1] end
  else . end
| if (.results | length == 0) or (all(.results[]; digest($version)) | not) then
    error("missing or invalid digest status/evidence")
  else . end
| if ($articles | length) == 1 and
    (any(.results[]; .skipped_collection != false or has("article_status") or has("article_slot"))) then
    error("ambiguous legacy article metadata")
  else . end
| if ($articles | length) == 1 then
    .results |= map(. + {article_status: $articles[0].article_status, article_slot: $articles[0].slot})
  else . end
# Log only fixed statuses/counts; never feed payloads, URLs, arbitrary keys or error text.
| {contract_version: $version, legacy_article_normalized: (($articles | length) == 1),
   owner_count, results: [.results[] | {
     status, discovered, sources_ok, sources_failed, skipped_collection,
     slot: (if (.slot | digest_slot) then .slot else null end),
     observed_message_id: (if (.observed_message_id | count_value and . > 0) then .observed_message_id else null end),
     checked_slots: (if (.checked_slots | count_value) then .checked_slots else null end),
     article_status: (if (.article_status | article_status) then .article_status else null end),
     article_slot: (if (.article_slot | article_slot) then .article_slot else null end),
     opportunities: (if (.opportunities | count_value) then .opportunities else null end),
     telegram_messages: (if (.telegram_messages | count_value) then .telegram_messages else null end)
   }]}
