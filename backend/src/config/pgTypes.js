// Return DATE columns as plain 'YYYY-MM-DD' strings. Without this, node-postgres builds a JS Date at
// local midnight, which shifts the day when serialised to JSON in UTC. Import this before using pg.
import pg from 'pg';
pg.types.setTypeParser(1082, (v) => v);
