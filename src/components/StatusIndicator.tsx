import {
  AlertCircle,
  CheckCircle2,
  Clock,
  Hammer,
  HeartPulse,
  RotateCw,
  ShieldCheck,
  XCircle,
} from 'lucide-react';
import type { BuildStatus, ContainerStatus, HealthStatus } from '../types/devops';

interface StatusProps {
  value: string;
}

export function ContainerStatusLabel({ status }: { status: ContainerStatus }) {
  switch (status) {
    case 'running':
      return (
        <span className="inline-flex items-center gap-1.5 text-xs font-medium text-emerald-400 whitespace-nowrap">
          <CheckCircle2 className="w-3.5 h-3.5 shrink-0" />
          Running
        </span>
      );
    case 'exited':
      return (
        <span className="inline-flex items-center gap-1.5 text-xs font-medium text-rose-400 whitespace-nowrap">
          <XCircle className="w-3.5 h-3.5 shrink-0" />
          Exited
        </span>
      );
    case 'restarting':
      return (
        <span className="inline-flex items-center gap-1.5 text-xs font-medium text-violet-400 whitespace-nowrap">
          <RotateCw className="w-3.5 h-3.5 shrink-0" />
          Restarting
        </span>
      );
    case 'building':
      return (
        <span className="inline-flex items-center gap-1.5 text-xs font-medium text-violet-400 whitespace-nowrap">
          <Hammer className="w-3.5 h-3.5 shrink-0" />
          Building
        </span>
      );
    default:
      return (
        <span className="inline-flex items-center gap-1.5 text-xs font-medium text-slate-400 whitespace-nowrap">
          <Clock className="w-3.5 h-3.5 shrink-0" />
          {status}
        </span>
      );
  }
}

export function BuildStatusLabel({ status }: { status: BuildStatus }) {
  switch (status) {
    case 'succeeded':
      return (
        <span className="inline-flex items-center gap-1.5 text-xs font-medium text-emerald-400 whitespace-nowrap">
          <CheckCircle2 className="w-3.5 h-3.5 shrink-0" />
          Succeeded
        </span>
      );
    case 'failed':
      return (
        <span className="inline-flex items-center gap-1.5 text-xs font-medium text-rose-400 whitespace-nowrap">
          <AlertCircle className="w-3.5 h-3.5 shrink-0" />
          Build Failed
        </span>
      );
    case 'building':
      return (
        <span className="inline-flex items-center gap-1.5 text-xs font-medium text-violet-400 whitespace-nowrap">
          <Hammer className="w-3.5 h-3.5 shrink-0" />
          Building
        </span>
      );
    default:
      return (
        <span className="inline-flex items-center gap-1.5 text-xs font-medium text-slate-400 whitespace-nowrap">
          <Clock className="w-3.5 h-3.5 shrink-0" />
          Queued
        </span>
      );
  }
}

export function HealthStatusLabel({ status }: { status: HealthStatus }) {
  switch (status) {
    case 'healthy':
      return (
        <span className="inline-flex items-center gap-1.5 text-xs font-medium text-emerald-400 whitespace-nowrap">
          <HeartPulse className="w-3.5 h-3.5 shrink-0" />
          Healthy
        </span>
      );
    case 'unhealthy':
      return (
        <span className="inline-flex items-center gap-1.5 text-xs font-medium text-rose-400 whitespace-nowrap">
          <AlertCircle className="w-3.5 h-3.5 shrink-0" />
          Unhealthy
        </span>
      );
    case 'starting':
      return (
        <span className="inline-flex items-center gap-1.5 text-xs font-medium text-violet-400 whitespace-nowrap">
          <RotateCw className="w-3.5 h-3.5 shrink-0" />
          Starting
        </span>
      );
    default:
      return (
        <span className="inline-flex items-center gap-1.5 text-xs font-medium text-slate-400 whitespace-nowrap">
          <Clock className="w-3.5 h-3.5 shrink-0" />
          None
        </span>
      );
  }
}

export function HealedMarker({ healed }: { healed: boolean }) {
  if (!healed) return null;
  return (
    <span className="inline-flex items-center gap-1 text-xs font-medium text-violet-400 whitespace-nowrap">
      <ShieldCheck className="w-3.5 h-3.5 shrink-0" />
      Auto-Healed
    </span>
  );
}

export function GenericOutcomeText({ value }: StatusProps) {
  const isSuccess = value.toLowerCase() === 'recovered' || value.toLowerCase() === 'running';
  return (
    <span
      className={`inline-flex items-center gap-1.5 text-xs font-medium whitespace-nowrap ${
        isSuccess ? 'text-emerald-400' : 'text-rose-400'
      }`}
    >
      {isSuccess ? (
        <CheckCircle2 className="w-3.5 h-3.5 shrink-0" />
      ) : (
        <XCircle className="w-3.5 h-3.5 shrink-0" />
      )}
      {isSuccess ? 'Recovered' : 'Failed'}
    </span>
  );
}
