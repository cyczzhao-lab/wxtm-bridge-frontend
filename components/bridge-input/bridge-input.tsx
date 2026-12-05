import React, { useEffect } from 'react'
import { Controller, useFormContext } from 'react-hook-form'
import { TextField } from '@mui/material'

import { BridgeInputProps } from './bridge-input.types'
import { useBridgeInfo } from '@/hooks/use-bridge-info'
import { formatTokenAmount, parseWxtmTokenAmount } from '@/utils/parse-wxtm-token-amount'
import { config } from '@/config'

export const BridgeInput = ({ route, availableBalance, remainingDailyLimit }: BridgeInputProps) => {
  const { fromToken } = useBridgeInfo(route)
  const { minAmount, maxAmount, tariToken } = route.asset
  const {
    control,
    getValues,
    trigger,
    formState: { errors },
  } = useFormContext()

  useEffect(() => {
    const currentAmount = getValues('amount')
    if (currentAmount !== '' && currentAmount !== undefined) {
      void trigger('amount')
    }
  }, [
    availableBalance,
    fromToken,
    getValues,
    maxAmount,
    minAmount,
    remainingDailyLimit,
    route.asset.chainId,
    route.asset.kind,
    route.isWrapping,
    tariToken,
    trigger,
  ])

  // Helper to block invalid keys
  const handleKeyDown = (e: React.KeyboardEvent<HTMLInputElement>) => {
    const allowedKeys = [
      'Backspace',
      'Tab',
      'ArrowLeft',
      'ArrowRight',
      'Delete',
      'Home',
      'End',
      '.', // Allow decimal point
    ]
    // Allow Ctrl/Cmd + A,C,V,X for copy/paste/select all
    if ((e.ctrlKey || e.metaKey) && ['a', 'c', 'v', 'x'].includes(e.key.toLowerCase())) {
      return
    }
    // Allow digits and allowed keys only
    if (!allowedKeys.includes(e.key) && (e.key < '0' || e.key > '9')) {
      e.preventDefault()
    }
  }

  const handleChange = (onChange: (value: string) => void) => (e: React.ChangeEvent<HTMLInputElement>) => {
    let value = e.target.value

    // Remove non-digit characters except decimal point
    const [rawInteger = '', ...rawFractionParts] = value.split('.')
    const limitedInteger = rawInteger.replace(/\D/g, '').slice(0, 10)

    // Reconstruct value with decimal part if any
    if (rawFractionParts.length > 0) {
      const decimalPart = rawFractionParts.join('').replace(/\D/g, '')
      const normalizedInteger = limitedInteger === '' ? '0' : limitedInteger
      value = normalizedInteger + '.' + decimalPart
    } else {
      value = limitedInteger
    }

    onChange(value)
  }

  const getFontSize = (length: number) => {
    if (length < 10) return '22px'
    if (length < 14) return '18px'
    if (length < 18) return '14px'
    return '10px'
  }

  const helperText = errors.amount?.message

  return (
    <Controller
      name="amount"
      control={control}
      rules={{
        pattern: {
          value: /^\d+(\.\d{0,6})?$/,
          message: 'Max 6 decimal places allowed',
        },
        validate: (value) => {
          if (value === '' || value === undefined) {
            return 'Amount is required'
          }
          let amount
          try {
            amount = BigInt(parseWxtmTokenAmount(value))
          } catch {
            return 'Amount must be a valid number'
          }
          if (amount < BigInt(minAmount) * BigInt(config.MICRO_XTM_PER_XTM)) {
            return `Min amount is ${minAmount.toLocaleString()} ${fromToken}`
          }
          if (amount > BigInt(maxAmount) * BigInt(config.MICRO_XTM_PER_XTM)) {
            return `Max amount is ${maxAmount} ${fromToken}`
          }
          if (amount > availableBalance) {
            return `Not enough ${fromToken}`
          }
          if (!route.isWrapping && remainingDailyLimit !== undefined && amount > remainingDailyLimit) {
            return `Daily limit exceeded. Remaining: ${formatTokenAmount(remainingDailyLimit, 6)} ${tariToken}`
          }
          return true
        },
      }}
      render={({ field }) => (
        <TextField
          {...field}
          type="number"
          variant="standard"
          placeholder="0"
          error={Boolean(errors.amount)}
          helperText={helperText as React.ReactNode}
          onKeyDown={handleKeyDown}
          onChange={handleChange(field.onChange)}
          slotProps={{
            input: {
              disableUnderline: true,
              inputMode: 'decimal',
              inputProps: {
                style: {
                  fontSize: getFontSize(String(field.value ?? '').length),
                  fontWeight: 500,
                  minWidth: '180px',
                  width: '100%',
                  padding: 0,
                  appearance: 'textfield',
                },
              },
              style: {
                display: 'flex',
                alignItems: 'center',
                height: '35px',
                paddingTop: '10px',
              },
            },
          }}
          sx={{
            '& .MuiInputBase-input': {
              appearance: 'textfield',
              '&::-webkit-outer-spin-button, &::-webkit-inner-spin-button': {
                appearance: 'none',
                margin: 0,
              },
            },
            '& .Mui-error': {
              fontSize: '11px',
              marginTop: '2px',
              '@media (max-width:1280px)': {
                fontSize: '9px',
              },
            },
          }}
        />
      )}
    />
  )
}
