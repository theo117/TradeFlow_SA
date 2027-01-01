import type { NextConfig } from "next";

const nextConfig: NextConfig = {
  output: "standalone",
  outputFileTracingIncludes: {
    "/api/invoices/*/pdf": ["./lib/pdf/fonts/**/*"],
    "/api/quotes/*/pdf": ["./lib/pdf/fonts/**/*"]
  },
  async headers() {
    return [
      {
        source: "/:path*",
        headers: [
          {
            key: "Content-Security-Policy",
            value:
              "default-src 'self'; script-src 'self' 'unsafe-inline'" + (process.env.NODE_ENV === "development" ? " 'unsafe-eval'" : "") + "; style-src 'self' 'unsafe-inline'; img-src 'self' data: blob: https://*.public.blob.vercel-storage.com https://*.blob.vercel-storage.com; font-src 'self' data:; connect-src 'self' https://api.resend.com https://graph.facebook.com https://www.payfast.co.za; form-action 'self' https://www.payfast.co.za; frame-ancestors 'none'; base-uri 'self'; object-src 'none'; upgrade-insecure-requests"
          },
          {
            key: "Strict-Transport-Security",
            value: "max-age=63072000; includeSubDomains; preload"
          },
          {
            key: "X-Content-Type-Options",
            value: "nosniff"
          },
          {
            key: "Referrer-Policy",
            value: "strict-origin-when-cross-origin"
          },
          {
            key: "Permissions-Policy",
            value:
              process.env.VOICE_QUOTES_ENABLED === "1" ||
              (process.env.NODE_ENV === "development" && process.env.NEXT_PUBLIC_VOICE_QUOTES === "1")
                ? "camera=(), microphone=(self), geolocation=(), payment=(), usb=(), interest-cohort=()"
                : "camera=(), microphone=(), geolocation=(), payment=(), usb=(), interest-cohort=()"
          },
          {
            key: "X-Frame-Options",
            value: "DENY"
          }
        ]
      }
    ];
  },
  experimental: {
    serverActions: {
      // Leaves room for the other settings fields around a 2MB logo.
      bodySizeLimit: "3mb"
    }
  },
  images: {
    remotePatterns: [
      {
        protocol: "https",
        hostname: "**.public.blob.vercel-storage.com"
      },
      {
        protocol: "https",
        hostname: "**.blob.vercel-storage.com"
      }
    ]
  }
};

export default nextConfig;
