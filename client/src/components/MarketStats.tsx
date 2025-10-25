import type React from 'react';
import { useMemo } from 'react';
import type { Market } from '../types';

interface MarketStatsProps {
  markets: Market[];
  loading: boolean;
}

const PERCENTAGE_DECIMAL_CT = 1;

const calculateStats = (markets: Market[]) => {
  const totalMarketCt = markets.length;
  const suspendedMarketCt = markets.filter((m) => m.is_suspended).length;
  const activeMarketCt = totalMarketCt - suspendedMarketCt;

  const formatPercentage = (value: number) => {
    if (totalMarketCt === 0) return '0.0';
    return ((value / totalMarketCt) * 100).toFixed(PERCENTAGE_DECIMAL_CT);
  };

  return {
    totalMarketCt,
    suspendedMarketCt,
    activeMarketCt,
    suspendedPc: formatPercentage(suspendedMarketCt),
    activePc: formatPercentage(activeMarketCt),
  };
};

export const MarketStats: React.FC<MarketStatsProps> = ({ markets, loading }) => {
  const stats = useMemo(() => calculateStats(markets), [markets]);

  if (loading) {
    return (
      <div className="market-stats">
        <StatCard label="Total Markets" value={0} loading />
        <StatCard label="Suspended" value={0} loading />
        <StatCard label="Active" value={0} loading />
      </div>
    );
  }

  return (
    <div className="market-stats">
      <StatCard label="Total Markets" value={stats.totalMarketCt} />
      <StatCard
        label="Suspended"
        value={stats.suspendedMarketCt}
        percentage={stats.suspendedPc}
        variant="suspended"
      />
      <StatCard
        label="Active"
        value={stats.activeMarketCt}
        percentage={stats.activePc}
        variant="active"
      />
    </div>
  );
};

// Using a separate StatCard component to reduce repetition with loading state
const StatCard: React.FC<{
  label: string;
  value: number;
  percentage?: string;
  variant?: 'suspended' | 'active';
  loading?: boolean;
}> = ({ label, value, percentage, variant, loading }) => (
  <div className={`stat-card ${variant ? `stat-${variant}` : ''}`}>
    <div className="stat-label">{label}</div>
    <div className="stat-value">
      {loading ? (
        'Loading...'
      ) : (
        <>
          {value}
          {!!percentage && <span className="stat-percentage"> ({percentage}%)</span>}
        </>
      )}
    </div>
  </div>
);
