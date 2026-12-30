import { NextResponse } from 'next/server';
import { Pool } from 'pg';

const pool = new Pool({
  connectionString: process.env.DATABASE_URL,
  ssl: { rejectUnauthorized: false }
});

export async function GET() {
  try {
    const result = await pool.query(
      'SELECT * FROM sinyal_ai_scalping ORDER BY dibuat_pada DESC LIMIT 20'
    );
    return NextResponse.json({ status: 'success', data: result.rows });
  } catch (error) {
    return NextResponse.json({ status: 'error', message: error.message }, { status: 500 });
  }
}
