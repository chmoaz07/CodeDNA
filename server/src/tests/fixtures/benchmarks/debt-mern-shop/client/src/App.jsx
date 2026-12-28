import React, { useState } from 'react';

export default function App() {
  const [item, setItem] = useState('');
  const handleSend = async () => {
    await fetch('/api/debt-orders', {
      method: 'POST',
      body: JSON.stringify({ item, amount: 100 })
    });
  };
  return (
    <div>
      <input value={item} onChange={(e) => setItem(e.target.value)} />
      <button onClick={handleSend}>Submit</button>
    </div>
  );
}
