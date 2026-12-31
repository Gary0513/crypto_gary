import { NextResponse } from 'next/server';
import { Pool } from 'pg';

// Wajib: tanpa ini Next.js menyimpan hasil GET ini saat build,
// jadi data baru dari database tidak pernah muncul sampai redeploy.
export const dynamic = 'force-dynamic';
export const revalidate = 0;

const pool = new Pool({
  connectionString: process.env.DATABASE_URL,
  ssl: { rejectUnauthorized: false }
});

export async function GET() {
  try {
    const result = await pool.query(
      'SELECT * FROM sinyal_ai_scalping ORDER BY dibuat_pada DESC LIMIT 20'
    );
    return NextResponse.json(
      { status: 'success', data: result.rows },
      { headers: { 'Cache-Control': 'no-store, max-age=0' } }
    );
  } catch (error) {
    return NextResponse.json({ status: 'error', message: error.message }, { status: 500 });
  }
}