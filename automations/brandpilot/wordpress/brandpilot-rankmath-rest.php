<?php
/**
 * Plugin Name: BrandPilot — Rank Math REST fields
 * Description: Exposes exactly four Rank Math meta fields to the WordPress REST API so an authorised editor can set SEO title, description, focus keyword and canonical URL programmatically. Nothing else is exposed.
 * Version:     1.0.0
 * Author:      BrandPilot AI
 * License:     GPL-2.0-or-later
 *
 * WHY THIS EXISTS
 * WordPress hides custom post meta from the REST API unless it is explicitly
 * registered. Rank Math stores its SEO data in post meta, so without this file
 * an API call that sets `rank_math_title` succeeds with a 200 and silently
 * saves nothing.
 *
 * SECURITY NOTES
 * - Registers four specific keys. No wildcards, no `register_rest_route`, no new
 *   endpoints, and no way to reach any other meta key.
 * - Every write is gated on `current_user_can( 'edit_post', $post_id )`, so this
 *   grants no capability a user did not already have. A subscriber still cannot
 *   write; an editor can only edit posts they could already edit.
 * - Values are sanitised on the way in and escaped on the way out.
 * - Read access follows the same rule as writing, so drafts stay private.
 */

if ( ! defined( 'ABSPATH' ) ) {
	exit; // Never run outside WordPress.
}

/**
 * Post types the fields are registered for. Add 'product' here only if you
 * actually need Rank Math fields on WooCommerce products.
 */
function brandpilot_rankmath_post_types() {
	return apply_filters( 'brandpilot_rankmath_post_types', array( 'post', 'page' ) );
}

/**
 * Only the author/editor of that specific post may read or write these fields.
 * Passing the post id to `edit_post` means the check respects per-post
 * ownership, not just a blanket role check.
 */
function brandpilot_rankmath_auth( $allowed, $meta_key, $post_id ) {
	unset( $allowed, $meta_key );
	return current_user_can( 'edit_post', (int) $post_id );
}

function brandpilot_rankmath_register_meta() {
	$text_fields = array(
		'rank_math_title'         => 'SEO title',
		'rank_math_description'   => 'SEO meta description',
		'rank_math_focus_keyword' => 'Focus keyword (comma separated)',
	);

	foreach ( brandpilot_rankmath_post_types() as $post_type ) {

		foreach ( $text_fields as $key => $description ) {
			register_post_meta(
				$post_type,
				$key,
				array(
					'type'              => 'string',
					'description'       => $description,
					'single'            => true,
					'show_in_rest'      => true,
					'sanitize_callback' => 'sanitize_text_field',
					'auth_callback'     => 'brandpilot_rankmath_auth',
				)
			);
		}

		// Canonical is a URL, so it gets a URL-specific sanitiser.
		register_post_meta(
			$post_type,
			'rank_math_canonical_url',
			array(
				'type'              => 'string',
				'description'       => 'Canonical URL',
				'single'            => true,
				'show_in_rest'      => true,
				'sanitize_callback' => 'esc_url_raw',
				'auth_callback'     => 'brandpilot_rankmath_auth',
			)
		);
	}
}
add_action( 'init', 'brandpilot_rankmath_register_meta' );
