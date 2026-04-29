import React, { useState } from 'react';
import { api } from '../api/client';
import './CsvUploader.css';

export default function CsvUploader({ onUploadSuccess }) {
  const [file, setFile] = useState(null);
  const [loading, setLoading] = useState(false);
  const [error, setError] = useState('');
  const [success, setSuccess] = useState('');

  const handleFileChange = (e) => {
    if (e.target.files && e.target.files[0]) {
      setFile(e.target.files[0]);
    }
  };

  const handleUpload = async () => {
    if (!file) {
      setError('Please select a file first.');
      return;
    }
    setLoading(true);
    setError('');
    setSuccess('');

    const reader = new FileReader();
    reader.onload = async (e) => {
      try {
        const text = e.target.result;
        const lines = text.split('\n');
        const headers = lines[0].split(',').map((h) => h.trim().toLowerCase());
        
        const transactions = [];
        for (let i = 1; i < lines.length; i++) {
          if (!lines[i].trim()) continue;
          const values = lines[i].split(',').map((v) => v.trim());
          const tx = {};
          headers.forEach((header, index) => {
            tx[header] = values[index];
          });
          
          if (tx.type && tx.amount && tx.category && tx.date) {
             transactions.push({
               type: tx.type.toLowerCase(),
               amount: parseFloat(tx.amount),
               category: tx.category,
               date: new Date(tx.date).toISOString().slice(0, 10),
               description: tx.description || '',
               transactionKind: tx.transactionkind || 'one_time',
             });
          }
        }

        if (transactions.length === 0) {
          throw new Error('No valid transactions found in CSV. Headers must include type, amount, category, date.');
        }

        const res = await api.post('/transactions/bulk', transactions);
        setSuccess(res.data.message);
        if (onUploadSuccess) onUploadSuccess();
      } catch (err) {
        setError(err.response?.data?.message || err.message || 'Failed to parse or upload CSV.');
      } finally {
        setLoading(false);
      }
    };
    reader.readAsText(file);
  };

  return (
    <div className="csv-uploader">
      <h4>Import Transactions (CSV)</h4>
      <p className="csv-help">Format: type,amount,category,date,description (date as YYYY-MM-DD)</p>
      <input type="file" accept=".csv" onChange={handleFileChange} />
      <button onClick={handleUpload} disabled={loading} className="btn btn-primary" style={{marginLeft: '10px'}}>
        {loading ? 'Uploading...' : 'Upload'}
      </button>
      {error && <p className="form-error">{error}</p>}
      {success && <p style={{color: 'green', marginTop: '10px'}}>{success}</p>}
    </div>
  );
}
