import { createSlice, createAsyncThunk } from '@reduxjs/toolkit';
import axios from 'axios';

export const fetchShopProducts = createAsyncThunk('shop/fetchProducts', async () => {
  const res = await axios.get('/api/products');
  return res.data.products;
});

export const submitShopOrder = createAsyncThunk('shop/submitOrder', async (payload) => {
  const res = await axios.post('/api/orders', payload);
  return res.data.order;
});

const shopSlice = createSlice({
  name: 'shop',
  initialState: { products: [], orders: [], status: 'idle', error: null },
  reducers: {},
  extraReducers: (builder) => {
    builder
      .addCase(fetchShopProducts.pending, (state) => {
        state.status = 'loading';
        state.error = null;
      })
      .addCase(fetchShopProducts.fulfilled, (state, action) => {
        state.products = action.payload || [];
        state.status = 'succeeded';
      })
      .addCase(fetchShopProducts.rejected, (state, action) => {
        state.status = 'failed';
        state.error = action.error?.message || 'Failed to load products';
      })
      .addCase(submitShopOrder.fulfilled, (state, action) => {
        if (action.payload) state.orders.push(action.payload);
      })
      .addCase(submitShopOrder.rejected, (state, action) => {
        state.error = action.error?.message || 'Order submission failed';
      });
  }
});

export default shopSlice.reducer;
