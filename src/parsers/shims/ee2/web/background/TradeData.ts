// Upstream fills this from the undocumented trade API. The hub never calls it, so it stays empty.
export const useTradeData = () => ({
  load: async () => {},
  expressInterest() {},
  error: { value: null },
  tradeItemData: { value: new Set<string>() },
  tradeStatDataSet: { value: new Set<string>() },
  tradeStatData: { value: new Map() },
})
