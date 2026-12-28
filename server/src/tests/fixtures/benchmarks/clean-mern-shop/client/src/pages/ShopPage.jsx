import React, { useEffect, useState } from 'react';
import { useDispatch, useSelector } from 'react-redux';
import { fetchShopProducts, submitShopOrder } from '../store/shopSlice';

export default function ShopPage() {
  const dispatch = useDispatch();
  const products = useSelector((state) => state.shop.products);
  const [checkoutError, setCheckoutError] = useState('');

  useEffect(() => {
    dispatch(fetchShopProducts());
  }, [dispatch]);

  const handleCheckout = async (productId) => {
    setCheckoutError('');
    try {
      const response = await fetch('/api/orders', {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({ productId, quantity: 1 })
      });
      if (!response.ok) {
        throw new Error(`Order request failed (${response.status})`);
      }
      await dispatch(submitShopOrder({ productId, quantity: 1 }));
    } catch (err) {
      setCheckoutError(err.message || 'Unable to place order');
    }
  };

  return (
    <main>
      <h1>Clean Shop Catalog</h1>
      {checkoutError && <p role="alert">{checkoutError}</p>}
      <ul>
        {products.map((p) => (
          <li key={p._id}>
            <span>{p.title}</span>
            <button onClick={() => handleCheckout(p._id)}>Order Now</button>
          </li>
        ))}
      </ul>
    </main>
  );
}
