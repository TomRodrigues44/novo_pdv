    WITH new_order AS (
      INSERT INTO delivery_orders(store_code,external_order_id,order_status,payment_status,
        motoboy_id,motoboy_name,subtotal,delivery_fee,total,settlement_preview,settlement_preview_at)
      VALUES ('aparecida',$1,'delivered','pending','demo','Teste',35,5,40,
        '[{"type":"pix","amount_cents":1500,"change_cents":0,"net_cents":1500},
          {"type":"cash","amount_cents":3000,"change_cents":500,"net_cents":2500}]',now())
      RETURNING id
    )
    INSERT INTO delivery_order_items(order_id,product_name,category,quantity,unit_price,flavors)
      SELECT id,'Meio Cento - 50 unidades','salgados',1,35,'[]' FROM new_order
