import { Component, type ReactNode } from 'react'
import type { AnalyticsResult } from '../../types/agent'
import { ComparisonResult } from './ComparisonResult'
import { ImprovementPlanResult } from './ImprovementPlanResult'
import { RecurringIssuesResult } from './RecurringIssuesResult'
import { ReputationEvolutionResult } from './ReputationEvolutionResult'

interface Props {
  analytics: AnalyticsResult
}

interface BoundaryState {
  hasError: boolean
}

class AnalyticsErrorBoundary extends Component<{ children: ReactNode }, BoundaryState> {
  state: BoundaryState = { hasError: false }

  static getDerivedStateFromError(): BoundaryState {
    return { hasError: true }
  }

  render() {
    if (this.state.hasError) {
      return (
        <div className="intel-note-box" role="status">
          No se pudo renderizar la tarjeta analítica estructurada; consulta el resumen textual arriba.
        </div>
      )
    }
    return this.props.children
  }
}

function AnalyticsSwitch({ analytics }: Props) {
  switch (analytics.kind) {
    case 'comparison':
      return <ComparisonResult result={analytics} />
    case 'recurring_issues':
      return <RecurringIssuesResult result={analytics} />
    case 'improvement_plan':
      return <ImprovementPlanResult result={analytics} />
    case 'evolution':
      return <ReputationEvolutionResult result={analytics} />
    default:
      return null
  }
}

export function AnalyticsRenderer({ analytics }: Props) {
  return (
    <AnalyticsErrorBoundary>
      <AnalyticsSwitch analytics={analytics} />
    </AnalyticsErrorBoundary>
  )
}
