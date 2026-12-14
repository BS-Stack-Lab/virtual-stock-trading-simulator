const { randomUUID } = require('node:crypto');
const { newAccount } = require('./tossOrders.cjs');

const legacyId = 'toss';
function initialize(store) {
  store.toss ??= newAccount();
  store.toss.name ??= '기본 합성 계좌';
  store.toss.source ??= 'fixture';
  store.tossAccounts ??= {};
  store.tossSelected ??= { fixture: legacyId };
}
function list(store) {
  return [store.toss, ...Object.values(store.tossAccounts)];
}
function find(store, id) {
  return id === legacyId
    ? store.toss
    : Object.hasOwn(store.tossAccounts, id)
      ? store.tossAccounts[id]
      : null;
}
function create(input, source) {
  const name = typeof input?.name === 'string' ? input.name.trim() : '';
  const amount =
    typeof input?.initialUsd === 'string' && /^\d{1,9}(?:\.\d{1,2})?$/.test(input.initialUsd)
      ? Math.round(Number(input.initialUsd) * 10000)
      : NaN;
  if (
    !name ||
    name.length > 40 ||
    !Number.isSafeInteger(amount) ||
    amount < 0 ||
    amount > 10000000000000
  )
    throw Error('INVALID_ACCOUNT');
  return newAccount({ id: randomUUID(), name, source, amount });
}
function replace(store, account) {
  return account.id === legacyId
    ? { ...store, toss: account }
    : { ...store, tossAccounts: { ...store.tossAccounts, [account.id]: account } };
}
module.exports = { initialize, list, find, create, replace };
