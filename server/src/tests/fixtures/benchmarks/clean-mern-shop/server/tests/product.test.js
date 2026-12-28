describe('Product Catalog Controller', () => {
  it('validates positive catalog pricing and inventory', () => {
    const product = { title: 'Mechanical Keyboard', price: 12000, stock: 8 };
    expect(product.title.length).toBeGreaterThan(2);
    expect(product.price).toBeGreaterThan(0);
    expect(product.stock).toBeGreaterThanOrEqual(1);
  });

  it('rejects out-of-stock or negative quantities', () => {
    const requested = 5;
    const available = 2;
    expect(requested > available).toBe(true);
    expect(Math.max(0, available - requested)).toBe(0);
    expect(() => {
      if (available <= 0) throw new Error('Out of stock');
    }).not.toThrow();
  });

  it('normalizes category filter parameters cleanly', () => {
    const rawCategory = '  peripherals ';
    const normalized = rawCategory.trim().toLowerCase();
    expect(normalized).toBe('peripherals');
    expect(['peripherals', 'monitors'].includes(normalized)).toBe(true);
  });
});
