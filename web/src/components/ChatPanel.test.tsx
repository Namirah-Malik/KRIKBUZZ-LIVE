import '@testing-library/jest-dom/vitest'
import { cleanup, render, screen } from '@testing-library/react'
import { afterEach, describe, expect, it } from 'vitest'
import { ChatPanel } from './ChatPanel'

describe('ChatPanel', () => {
  afterEach(() => {
    cleanup()
  })

  it('9a. while logged out, shows Log in to chat prompt instead of bare input', () => {
    render(<ChatPanel matchId="demo" messages={[]} token="" />)

    expect(screen.getByText('Log in to chat')).toBeInTheDocument()
    expect(
      screen.queryByRole('button', { name: 'Send' })
    ).not.toBeInTheDocument()
  })
})
