// Rink registry. Adding a rink = write an adapter exporting fetchMonth(year, month) and register it here.
import * as macquarie from './adapters/macquarie.js';
import * as icezoo from './adapters/icezoo.js';

export const RINKS = {
  macquarie: {
    id: 'macquarie', name: 'Macquarie Ice Rink', short: 'Macquarie', abbr: 'Macquarie',
    enabled: true, adapter: macquarie, website: 'https://macquarieicerink.com.au/#calendar',
    prices: null, // later: { public: { adult: 23, adultWithHire: 28 }, … } keyed by session kind
  },
  icezoo: {
    id: 'icezoo', name: 'Ice Zoo', short: 'Ice Zoo', abbr: 'Alexandria',
    enabled: true, adapter: icezoo, website: 'https://icezoo.com/',
    prices: null,
  },
  canterbury: {
    id: 'canterbury', name: 'Canterbury Ice Rink', short: 'Canterbury', abbr: 'Canterbury',
    enabled: false, adapter: null, website: null, // TODO: add src/adapters/canterbury.js
    prices: null,
  },
};

export const publicRink = ({ adapter, ...r }) => r;
