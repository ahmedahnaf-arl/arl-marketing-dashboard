<?php
/**
 * One-off duplicate-post cleanup for a WordPress site (e.g. aerodrop.ai).
 *
 * Keeps the OLDEST post for each duplicated title and removes the rest.
 * Runs server-side via WordPress ($wpdb) — no SSH, no app password, no REST.
 * Only touches published posts whose title appears more than once, so your
 * unique-title (legit) posts are never affected.
 *
 * ── HOW TO USE ─────────────────────────────────────────────────────────────
 * 1. Set SECRET below to a long random string (change it!).
 * 2. Upload this file to the WordPress ROOT (same folder as wp-load.php,
 *    i.e. public_html/) using Hostinger File Manager.
 * 3. Visit, in the browser, in this order:
 *      https://aerodrop.ai/aerodrop-dedup.php?key=YOUR_SECRET&mode=preview
 *        → shows the duplicate titles + how many would be removed (changes nothing)
 *      https://aerodrop.ai/aerodrop-dedup.php?key=YOUR_SECRET&mode=trash
 *        → moves the duplicates to Trash (REVERSIBLE — restore from wp-admin Trash)
 *      https://aerodrop.ai/aerodrop-dedup.php?key=YOUR_SECRET&mode=delete
 *        → PERMANENTLY deletes them + their meta/terms/comments (not reversible)
 * 4. DELETE THIS FILE from the server when you are done.
 *
 * Note: this site currently has a malware mu-plugin that echoes its path on every
 * request, so the output may start with a "/home/u593..." line — ignore it, the
 * real report follows. (Remove wp-content/mu-plugins/current.php separately.)
 * ───────────────────────────────────────────────────────────────────────────
 */

const SECRET = 'CHANGE_ME_to_a_long_random_string_9f3a1c7e';

header('Content-Type: text/plain; charset=utf-8');

if (!isset($_GET['key']) || !hash_equals(SECRET, (string) $_GET['key'])) {
    http_response_code(403);
    exit("forbidden\n");
}

require __DIR__ . '/wp-load.php';
if (!defined('ABSPATH')) {
    exit("wp-load.php not found — put this file in the WordPress root.\n");
}

global $wpdb;
$p    = $wpdb->posts;
$mode = isset($_GET['mode']) ? $_GET['mode'] : 'preview';

// The subquery that identifies duplicated titles and the ID to KEEP (oldest).
$keepSub = "SELECT post_title, MIN(ID) AS keep_id FROM $p
            WHERE post_type='post' AND post_status='publish'
            GROUP BY post_title HAVING COUNT(*) > 1";

$dups = $wpdb->get_results(
    "SELECT post_title, COUNT(*) c, MIN(ID) keep_id FROM $p
      WHERE post_type='post' AND post_status='publish'
      GROUP BY post_title HAVING c > 1 ORDER BY c DESC"
);

$totalRemove = 0;
foreach ($dups as $d) {
    $totalRemove += ((int) $d->c - 1);
}

echo "== Duplicate cleanup ==\n";
echo "Duplicate titles: " . count($dups) . "\n";
foreach ($dups as $d) {
    echo "  - {$d->c} copies (keep #{$d->keep_id}):  {$d->post_title}\n";
}
echo "Would remove (keeping the oldest of each): {$totalRemove}\n\n";

if ($mode === 'preview') {
    echo "PREVIEW only — nothing changed.\n";
    echo "Next: &mode=trash  (reversible)  or  &mode=delete  (permanent).\n";
    exit;
}

if ($mode === 'trash') {
    $done = $wpdb->query(
        "UPDATE $p p
           JOIN ($keepSub) d ON p.post_title = d.post_title
            SET p.post_status = 'trash'
          WHERE p.post_type='post' AND p.post_status='publish' AND p.ID <> d.keep_id"
    );
    echo "Moved to Trash: " . (int) $done . "\n";
    echo "Verify in wp-admin → Posts. Restore from Trash if needed, or empty Trash to finish.\n";
    exit;
}

if ($mode === 'delete') {
    $ids = $wpdb->get_col(
        "SELECT p.ID FROM $p p
           JOIN ($keepSub) d ON p.post_title = d.post_title
          WHERE p.post_type='post' AND p.post_status='publish' AND p.ID <> d.keep_id"
    );
    $n = count($ids);
    echo "Permanently deleting {$n} posts...\n";
    $deleted = 0;
    foreach (array_chunk($ids, 500) as $chunk) {
        $in = implode(',', array_map('intval', $chunk));
        $wpdb->query("DELETE FROM {$wpdb->postmeta}          WHERE post_id       IN ($in)");
        $wpdb->query("DELETE FROM {$wpdb->term_relationships} WHERE object_id     IN ($in)");
        $wpdb->query("DELETE FROM {$wpdb->comments}           WHERE comment_post_ID IN ($in)");
        $deleted += (int) $wpdb->query("DELETE FROM $p WHERE ID IN ($in)");
    }
    echo "Permanently deleted: {$deleted} posts (plus their meta / term links / comments).\n";
    echo "DELETE THIS SCRIPT FILE now.\n";
    exit;
}

echo "Unknown mode. Use preview | trash | delete.\n";
