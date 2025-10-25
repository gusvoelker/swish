import type { ResultSetHeader, RowDataPacket } from 'mysql2';
import { getPool } from '../config/database';
import type { MarketWithDetails } from '../types';

const pool = getPool();

export class MarketService {
  async getAllMarketsWithDetails(): Promise<MarketWithDetails[]> {
    const query = `
      SELECT
        m.*,
        p.name as player_name,
        p.team_nickname,
        p.team_abbr,
        p.position,
        st.name as stat_type_name,
        alt_stats.low_line,
        alt_stats.high_line
      FROM markets m
      JOIN players p ON m.player_id = p.id
      JOIN stat_types st ON m.stat_type_id = st.id
      LEFT JOIN (
        SELECT 
          player_id, 
          stat_type_id, 
          MIN(line) as low_line, 
          MAX(line) as high_line
        FROM alternates
        GROUP BY player_id, stat_type_id
      ) alt_stats ON alt_stats.player_id = m.player_id AND alt_stats.stat_type_id = m.stat_type_id
      ORDER BY p.name, st.name
    `;

    const [rows] = await pool.execute(query);
    const markets = rows as any[];

    // Calculate suspension status for each market
    // Note: This still requires individual checks due to complex business logic
    const enrichedMarkets = await Promise.all(
      markets.map(async (market) => {
        const is_suspended = await this.isMarketSuspended(market);

        return {
          ...market,
          low_line: market.low_line || market.line,
          high_line: market.high_line || market.line,
          is_suspended,
        };
      })
    );

    return enrichedMarkets;
  }

  async getLowHighLines(
    playerId: number,
    statTypeId: number
  ): Promise<{ low_line: number | null; high_line: number | null }> {
    const query = `
      SELECT MIN(line) as low_line, MAX(line) as high_line
      FROM alternates
      WHERE player_id = ? AND stat_type_id = ?
    `;

    const [rows] = await pool.execute(query, [playerId, statTypeId]);
    const result = (rows as any[])[0];

    return {
      low_line: result.low_line,
      high_line: result.high_line,
    };
  }

  async computeSuspensionStatus(market: any): Promise<boolean> {
    // Rule 1: Check marketSuspended flag
    if (market.market_suspended === 1) {
      return true;
    }

    // Rule 2: Check if optimal line exists in alternates
    const optimalLineQuery = `
      SELECT COUNT(*) as count
      FROM alternates
      WHERE player_id = ? AND stat_type_id = ? AND line = ?
    `;

    const [optimalRows] = await pool.execute(optimalLineQuery, [
      market.player_id,
      market.stat_type_id,
      market.line,
    ]);

    const optimalLineExists = (optimalRows as any[])[0].count > 0;

    if (!optimalLineExists) {
      return true;
    }

    // Rule 3: Check probabilities for optimal line
    // Check if market should be suspended based on probabilities
    const probabilityQuery = `
      SELECT under_odds, over_odds, push_odds
      FROM alternates
      WHERE player_id = ? AND stat_type_id = ? AND line = ?
      LIMIT 1
    `;

    const [probRows] = await pool.execute(probabilityQuery, [
      market.player_id,
      market.stat_type_id,
      market.line,
    ]);

    if ((probRows as any[]).length === 0) {
      return true;
    }

    const probabilities = (probRows as any[])[0];
    const hasValidProbability = [
      probabilities.under_odds,
      probabilities.over_odds,
      probabilities.push_odds,
    ].some((p) => p >= 0.4);

    return !hasValidProbability;
  }

  async isMarketSuspended(market: any): Promise<boolean> {
    // If there's a manual override, use that
    if (market.manual_suspension !== null) {
      return Boolean(market.manual_suspension);
    }
    // Otherwise compute based on full business rules
    return await this.computeSuspensionStatus(market);
  }

  // Update manual suspension for a market
  async updateManualSuspension(marketId: number, suspended: boolean | null): Promise<boolean> {
    // I removed the parameterization of updated_at since I was just going to set it as the current time anyways
    // If there was a need to let the client specify the updated_at time, I would add it back as a parameter in the query and the function
    const query = `
        UPDATE markets
        SET manual_suspension = ?, updated_at = NOW()
        WHERE id = ?
      `;

    const suspendedValue = suspended === null ? null : suspended ? 1 : 0;

    const [result] = await pool.execute<ResultSetHeader>(query, [suspendedValue, marketId]);

    /**
      I previously had this as the check return result.affectedRows > 0; and while this was simpler result.affectedRows
      will be 0 even if a row is matched if it is not updated.

      This means that a repeated toggle of this call could potentially lead to 404 not found errors even though the row exists.

      If the client sends a request to update the manual suspension status of a market that is already in the desired state, 
      it should return true since the end result is what the client wants.

      I am including a check for the existence of a row before failing. There is no performance hit if there is a row is changed (most likely result),
      and only a minimal one if there isn't.

      An alternative more performant solution would be to use the ResultSetHeader.info property which is a string that looks like this: "Rows matched: 1  Changed: 1  Warnings: 0"
      Which could then be parsed like so:
        const match = /Rows matched:\s+(\d+)/.exec(result.info || '');
        const rowsMatched = match ? Number(match[1]) : 0;
      The downside of this is that it is reliant on something we don't control which is why I am opting for the first solution.

    */
    if (result.affectedRows > 0) {
      return true;
    }

    const marketExistsQuery = 'SELECT 1 FROM markets WHERE id = ? LIMIT 1';
    const [rows] = await pool.execute<RowDataPacket[]>(marketExistsQuery, [marketId]);

    return rows.length > 0;
  }

  async getFilteredMarkets(filters: {
    position?: string;
    statType?: string;
    suspensionStatus?: string;
    search?: string;
  }): Promise<MarketWithDetails[]> {
    let query = `
      SELECT
        m.*,
        p.name as player_name,
        p.team_nickname,
        p.team_abbr,
        p.position,
        st.name as stat_type_name,
        alt_stats.low_line,
        alt_stats.high_line
      FROM markets m
      JOIN players p ON m.player_id = p.id
      JOIN stat_types st ON m.stat_type_id = st.id
      LEFT JOIN (
        SELECT 
          player_id, 
          stat_type_id, 
          MIN(line) as low_line, 
          MAX(line) as high_line
        FROM alternates
        GROUP BY player_id, stat_type_id
      ) alt_stats ON alt_stats.player_id = m.player_id AND alt_stats.stat_type_id = m.stat_type_id
      WHERE 1=1
    `;

    const params: any[] = [];

    if (filters.position) {
      query += ' AND p.position = ?';
      params.push(filters.position);
    }

    if (filters.statType) {
      query += ' AND st.name = ?';
      params.push(filters.statType);
    }

    if (filters.search?.trim()) {
      // Added team_abbr to search
      // Will still not show results for things like "GSW - Warriors" since that search combines team names and
      // team abbreviations but leaving that for now
      query += ' AND (p.name LIKE ? OR p.team_nickname LIKE ? OR p.team_abbr LIKE ?)';
      params.push(`%${filters.search}%`, `%${filters.search}%`, `%${filters.search}%`);
    }

    query += ' ORDER BY p.name, st.name';

    const [rows] = await pool.execute(query, params);
    const markets = rows as any[];

    // Calculate suspension status for each market
    const enrichedMarkets = await Promise.all(
      markets.map(async (market) => {
        const is_suspended = await this.isMarketSuspended(market);

        return {
          ...market,
          low_line: market.low_line || market.line,
          high_line: market.high_line || market.line,
          is_suspended,
        };
      })
    );

    // Apply suspension filter in memory (inefficient)
    if (filters.suspensionStatus) {
      const isSuspended = filters.suspensionStatus === 'suspended';
      return enrichedMarkets.filter((market) => market.is_suspended === isSuspended);
    }

    return enrichedMarkets;
  }
}
