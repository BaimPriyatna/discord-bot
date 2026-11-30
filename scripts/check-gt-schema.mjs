import { openDatabase } from '../src/shared/database.js';

const db = openDatabase('data/bot.db');

const cols = name => db.prepare(`PRAGMA table_info(${name})`).all().map(c => c.name);

const txCols   = cols('gt_transactions');
const offerCols = cols('gt_offers');
const compTables = db.prepare("SELECT name FROM sqlite_master WHERE type='table' AND name='gt_offer_components'").all();

let fail = 0;

function check(label, cond) {
  console.log(`${cond ? '✓' : '✗'} ${label}`);
  if (!cond) fail++;
}

check('gt_transactions has transaction_method', txCols.includes('transaction_method'));
check('gt_offers has note column',              offerCols.includes('note'));
check('gt_offer_components table exists',       compTables.length === 1);

const compCols = cols('gt_offer_components');
check('gt_offer_components.offer_id',       compCols.includes('offer_id'));
check('gt_offer_components.side',           compCols.includes('side'));
check('gt_offer_components.component_type', compCols.includes('component_type'));
check('gt_offer_components.item_name',      compCols.includes('item_name'));
check('gt_offer_components.currency',       compCols.includes('currency'));
check('gt_offer_components.quantity',       compCols.includes('quantity'));

db.close();

console.log(`\n${fail === 0 ? 'All schema checks passed.' : `${fail} check(s) FAILED.`}`);
if (fail > 0) process.exit(1);
