// Indonesian (default) dictionary = union of all namespaces. Key prefixes are unique per namespace
// (enforced by src/i18n/i18n.test.ts), so the spread never silently overrides a key.
import { common } from './common';
import { enums } from './enums';
import { shell } from './shell';
import { ops } from './ops';
import { planning } from './planning';
import { orders } from './orders';
import { master } from './master';
import { analytics } from './analytics';
import { network } from './network';
import { networkOps } from './networkOps';
import { procurement } from './procurement';

export const namespaces = { common, enums, shell, ops, planning, orders, master, analytics, network, networkOps, procurement };

export const id = {
  ...common,
  ...enums,
  ...shell,
  ...ops,
  ...planning,
  ...orders,
  ...master,
  ...analytics,
  ...network,
  ...networkOps,
  ...procurement,
};
