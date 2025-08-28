SELECT v.id AS variantId,
       v.sku,
       COALESCE(SUM(sl.qty), 0) AS stock
FROM Variant v
LEFT JOIN StockLedger sl ON sl.variantId = v.id
GROUP BY v.id, v.sku
ORDER BY v.sku;
