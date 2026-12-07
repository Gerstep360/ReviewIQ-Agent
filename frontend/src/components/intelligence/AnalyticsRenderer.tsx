import type { AnalyticsResult } from '../../types/agent'
import { ComparisonResult } from './ComparisonResult'
import { ImprovementPlanResult } from './ImprovementPlanResult'
import { RecurringIssuesResult } from './RecurringIssuesResult'
import { ReputationEvolutionResult } from './ReputationEvolutionResult'

interface Props {
  analytics: AnalyticsResult
}

export function AnalyticsRenderer({ analytics }: Props) {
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
