import { jsx as _jsx, jsxs as _jsxs } from 'react/jsx-runtime';
import { useEffect, useRef } from 'react';
import { ChevronDown } from 'lucide-react';

export function MultiSelectDropdown({ label, options, value, onChange }) {
    const selectedValues = Array.isArray(value) ? value : [];
    const availableOptions = Array.isArray(options) ? options : [];
    const dropdownRef = useRef(null);

    useEffect(() => {
        const closeOnOutsideClick = (event) => {
            if (dropdownRef.current && !dropdownRef.current.contains(event.target)) {
                dropdownRef.current.open = false;
            }
        };
        document.addEventListener('pointerdown', closeOnOutsideClick);
        return () => document.removeEventListener('pointerdown', closeOnOutsideClick);
    }, []);

    return _jsxs('div', {
        className: 'space-y-1.5',
        children: [
            _jsx('label', {
                className: 'text-xs font-semibold text-slate-700',
                children: label,
            }),
            _jsxs('details', {
                ref: dropdownRef,
                className: 'group relative',
                children: [
                    _jsxs('summary', {
                        className: 'flex w-full cursor-pointer list-none items-center justify-between rounded-lg border border-slate-300 bg-white px-3 py-2 text-left text-xs text-slate-700 focus-visible:outline-2 focus-visible:outline-blue-600',
                        children: [
                            _jsx('span', {
                                className: 'truncate',
                                children: selectedValues.length
                                    ? `${selectedValues.length} Team Lead${selectedValues.length === 1 ? '' : 's'} selected`
                                    : 'Select Team Leads',
                            }),
                            _jsx(ChevronDown, {
                                className: 'ml-2 h-4 w-4 shrink-0 transition-transform group-open:rotate-180',
                            }),
                        ],
                    }),
                    _jsx('div', {
                        className: 'absolute z-30 mt-1 max-h-52 w-full overflow-y-auto rounded-lg border border-slate-200 bg-white p-2 shadow-lg',
                        children: availableOptions.length
                            ? availableOptions.map((option) => _jsxs('label', {
                                className: 'flex cursor-pointer items-center gap-2 rounded-md px-2 py-1.5 text-xs text-slate-700 hover:bg-slate-50',
                                children: [
                                    _jsx('input', {
                                        type: 'checkbox',
                                        checked: selectedValues.includes(option.value),
                                        onChange: (event) => {
                                            const nextValues = new Set(selectedValues);
                                            if (event.target.checked) {
                                                nextValues.add(option.value);
                                            }
                                            else {
                                                nextValues.delete(option.value);
                                            }
                                            onChange(Array.from(nextValues));
                                        },
                                        className: 'h-4 w-4 rounded border-slate-300 accent-blue-700',
                                    }),
                                    _jsx('span', { children: option.label }),
                                ],
                            }, option.value))
                            : _jsx('p', {
                                className: 'px-2 py-1.5 text-xs text-slate-500',
                                children: 'No active Team Leads available.',
                            }),
                    }),
                ],
            }),
            _jsx('p', {
                className: 'text-[10px] text-slate-500',
                children: 'Every selected Team Lead will see the JDs and team activity for this client team.',
            }),
        ],
    });
}
