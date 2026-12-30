import { NextResponse } from 'next/server';
import { neon } from '@neondatabase/serverless';

export async function GET() {
  try {
    if (!process.env.DATABASE_URL) {
      return NextResponse.json(
        { status: 'error', message: 'DATABASE_URL belum diatur di environment variables' },
        { status: 500 }
      );
    }

    const sql = neon(process.env.DATABASE_URL);
    await sql`
      CREATE TABLE IF NOT EXISTS jurnal_trading (
        id SERIAL PRIMARY KEY,
        pair VARCHAR(20) NOT NULL,
        posisi VARCHAR(10) NOT NULL,
        harga_masuk NUMERIC NOT NULL,
        catatan TEXT,
        dibuat_pada TIMESTAMP DEFAULT CURRENT_TIMESTAMP
      )
    `;

    const rows = await sql`SELECT * FROM jurnal_trading ORDER BY dibuat_pada DESC LIMIT 50`;
    return NextResponse.json({ status: 'success', data: rows });
  } catch (error) {
    return NextResponse.json({ status: 'error', message: error.message }, { status: 500 });
  }
}

export async function POST(request) {
  try {
    if (!process.env.DATABASE_URL) {
      return NextResponse.json(
        { status: 'error', message: 'DATABASE_URL belum diatur' },
        { status: 500 }
      );
    }

    const body = await request.json();
    const { pair, posisi, harga_masuk, catatan } = body;

    if (!pair || !posisi || !harga_masuk) {
      return NextResponse.json(
        { status: 'error', message: 'Field pair, posisi, dan harga_masuk wajib diisi' },
        { status: 400 }
      );
    }

    const sql = neon(process.env.DATABASE_URL);
    const result = await sql`
      INSERT INTO jurnal_trading (pair, posisi, harga_masuk, catatan)
      VALUES (${pair}, ${posisi}, ${harga_masuk}, ${catatan || ''})
      RETURNING *
    `;

    return NextResponse.json({ status: 'success', data: result[0] });
  } catch (error) {
    return NextResponse.json({ status: 'error', message: error.message }, { status: 500 });
  }
}
