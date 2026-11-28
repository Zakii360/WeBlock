'use strict';

// Query parameters that exist only to follow you around. Removed from every
// request by one static rule (see build-rules.js).
module.exports = [
  'utm_source', 'utm_medium', 'utm_campaign', 'utm_term', 'utm_content', 'utm_id', 'utm_name',
  'utm_brand', 'utm_social', 'utm_social-type',
  'fbclid', 'gclid', 'gclsrc', 'dclid', 'gbraid', 'wbraid', 'msclkid', 'twclid', 'ttclid',
  'li_fat_id', 'mc_eid', 'mc_cid', 'igshid', 'yclid', '_hsenc', '_hsmi', '__hssc', '__hstc',
  'mkt_tok', 'vero_id', 'oly_anon_id', 'oly_enc_id', 'rb_clickid', 's_cid', 'ml_subscriber',
  'ml_subscriber_hash', 'irclickid', 'ScCid', '_openstat', 'wickedid', 'hsa_acc', 'hsa_cam',
  'hsa_grp', 'hsa_ad', 'hsa_src', 'hsa_tgt', 'hsa_kw', 'hsa_mt', 'hsa_net', 'hsa_ver'
];
