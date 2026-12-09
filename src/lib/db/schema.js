/**
 * NOTE-ATLAS IndexedDB Schema (`note_atlas_db_v1`)
 * Exact 5 object stores specified in Section 8.
 */

export const DB_NAME = 'note_atlas_db_v1';
export const DB_VERSION = 1;

export const STORES = {
	WRITER_PROFILE: 'writer_profile',
	PAGES_DOCS: 'pages_docs',
	DATABASES_SETS: 'databases_sets',
	FLASHCARDS_SRS: 'flashcards_srs',
	OFFLINE_SYNC_QUEUE: 'offline_sync_queue'
};

export const STORE_SPECS = [
	{ name: STORES.WRITER_PROFILE, keyPath: 'id', autoIncrement: false },
	{ name: STORES.PAGES_DOCS, keyPath: 'id', autoIncrement: false },
	{ name: STORES.DATABASES_SETS, keyPath: 'id', autoIncrement: false },
	{ name: STORES.FLASHCARDS_SRS, keyPath: 'id', autoIncrement: false },
	{ name: STORES.OFFLINE_SYNC_QUEUE, keyPath: 'id', autoIncrement: true }
];
