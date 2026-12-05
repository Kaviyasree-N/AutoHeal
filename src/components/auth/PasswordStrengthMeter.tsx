import { Check, X } from 'lucide-react';

interface PasswordStrengthMeterProps {
  password: string;
}

export function evaluatePasswordStrength(password: string) {
  const checks = [
    { id: 'length', label: 'At least 8 characters', passed: password.length >= 8 },
    { id: 'upper', label: 'Uppercase letter', passed: /[A-Z]/.test(password) },
    { id: 'lower', label: 'Lowercase letter', passed: /[a-z]/.test(password) },
    { id: 'digit', label: 'Number (0-9)', passed: /\d/.test(password) },
    { id: 'special', label: 'Special character', passed: /[^A-Za-z0-9]/.test(password) },
  ];
  const score = checks.filter((c) => c.passed).length;
  const label =
    score <= 2 ? 'Weak' : score === 3 ? 'Fair' : score === 4 ? 'Good' : 'Strong';
  const barColor =
    score <= 2
      ? 'bg-rose-500'
      : score === 3
      ? 'bg-amber-500'
      : score === 4
      ? 'bg-sky-500'
      : 'bg-emerald-500';

  return { checks, score, label, barColor, allPassed: score === checks.length };
}

export function PasswordStrengthMeter({ password }: PasswordStrengthMeterProps) {
  if (!password) return null;
  const { checks, score, label, barColor } = evaluatePasswordStrength(password);

  return (
    <div className="space-y-2.5 pt-1">
      <div className="flex items-center justify-between text-xs">
        <span className="text-slate-400">Password strength</span>
        <span
          className={`font-medium ${
            score <= 2
              ? 'text-rose-400'
              : score === 3
              ? 'text-amber-400'
              : score === 4
              ? 'text-sky-400'
              : 'text-emerald-400'
          }`}
        >
          {label} ({score}/5)
        </span>
      </div>

      <div className="grid grid-cols-5 gap-1.5" aria-hidden="true">
        {[1, 2, 3, 4, 5].map((step) => (
          <div
            key={step}
            className={`h-1.5 rounded-full transition-colors ${
              score >= step ? barColor : 'bg-slate-800'
            }`}
          />
        ))}
      </div>

      <ul className="grid grid-cols-1 sm:grid-cols-2 gap-1.5 text-xs">
        {checks.map((item) => (
          <li
            key={item.id}
            className={`flex items-center gap-1.5 ${
              item.passed ? 'text-emerald-300' : 'text-slate-500'
            }`}
          >
            {item.passed ? (
              <Check className="w-3.5 h-3.5 text-emerald-400 shrink-0" />
            ) : (
              <X className="w-3.5 h-3.5 text-slate-600 shrink-0" />
            )}
            <span>{item.label}</span>
          </li>
        ))}
      </ul>
    </div>
  );
}
