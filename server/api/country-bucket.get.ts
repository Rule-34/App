import { defineEventHandler, getHeader, setResponseHeader } from 'h3'
import { classifyCountryBucket } from '~~/config/country-bucket'

export default defineEventHandler((event) => {
  setResponseHeader(event, 'Cache-Control', 'no-store')

  return {
    bucket: classifyCountryBucket(getHeader(event, 'cf-ipcountry'))
  }
})
