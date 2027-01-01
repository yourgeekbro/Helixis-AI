package org.helixis.saml.config;

import java.io.BufferedReader;
import java.io.ByteArrayInputStream;
import java.io.ByteArrayOutputStream;
import java.io.IOException;
import java.io.InputStreamReader;
import java.nio.charset.StandardCharsets;
import java.util.Arrays;

import jakarta.servlet.ReadListener;
import jakarta.servlet.ServletInputStream;
import jakarta.servlet.http.HttpServletRequest;
import jakarta.servlet.http.HttpServletRequestWrapper;
import jakarta.servlet.http.HttpServletResponse;

import org.helixis.saml.config.SamlServiceProperties;
import org.springframework.web.filter.OncePerRequestFilter;

/** Buffers only authenticated internal requests and enforces route-specific body bounds. */
public final class SamlInternalRequestBodyLimitFilter extends OncePerRequestFilter {

    private static final int MAX_INTERNAL_JSON_BYTES = 16384;
    private final SamlServiceProperties properties;

    public SamlInternalRequestBodyLimitFilter(SamlServiceProperties properties) {
        this.properties = properties;
    }

    @Override
    protected void doFilterInternal(
            HttpServletRequest request,
            HttpServletResponse response,
            jakarta.servlet.FilterChain chain) throws jakarta.servlet.ServletException, IOException {
        if (!"POST".equalsIgnoreCase(request.getMethod())) {
            chain.doFilter(request, response);
            return;
        }

        int maximum = request.getRequestURI().contains("/responses/validate/")
                ? properties.maxFormBodyBytes()
                : MAX_INTERNAL_JSON_BYTES;
        long contentLength = request.getContentLengthLong();
        if (contentLength > maximum) {
            response.sendError(HttpServletResponse.SC_REQUEST_ENTITY_TOO_LARGE);
            return;
        }

        byte[] body = readBounded(request.getInputStream(), maximum);
        if (body == null) {
            response.sendError(HttpServletResponse.SC_REQUEST_ENTITY_TOO_LARGE);
            return;
        }
        try {
            chain.doFilter(new CachedBodyRequest(request, body), response);
        } finally {
            Arrays.fill(body, (byte) 0);
        }
    }

    private static byte[] readBounded(ServletInputStream input, int maximum) throws IOException {
        ByteArrayOutputStream output = new ByteArrayOutputStream(Math.min(maximum, 8192));
        byte[] buffer = new byte[8192];
        int total = 0;
        int read;
        while ((read = input.read(buffer)) != -1) {
            total += read;
            if (total > maximum) {
                Arrays.fill(buffer, (byte) 0);
                return null;
            }
            output.write(buffer, 0, read);
        }
        Arrays.fill(buffer, (byte) 0);
        return output.toByteArray();
    }

    private static final class CachedBodyRequest extends HttpServletRequestWrapper {
        private final byte[] body;
        private ServletInputStream stream;

        private CachedBodyRequest(HttpServletRequest request, byte[] body) {
            super(request);
            this.body = body;
        }

        @Override
        public int getContentLength() {
            return body.length;
        }

        @Override
        public long getContentLengthLong() {
            return body.length;
        }

        @Override
        public ServletInputStream getInputStream() {
            if (stream == null) {
                stream = new ServletInputStream() {
                    private final ByteArrayInputStream input = new ByteArrayInputStream(body);

                    @Override
                    public int read() {
                        return input.read();
                    }

                    @Override
                    public boolean isFinished() {
                        return input.available() == 0;
                    }

                    @Override
                    public boolean isReady() {
                        return true;
                    }

                    @Override
                    public void setReadListener(ReadListener readListener) {
                        try {
                            if (!isFinished()) {
                                readListener.onDataAvailable();
                            }
                            if (isFinished()) {
                                readListener.onAllDataRead();
                            }
                        } catch (IOException failure) {
                            readListener.onError(failure);
                        }
                    }
                };
            }
            return stream;
        }

        @Override
        public BufferedReader getReader() {
            return new BufferedReader(new InputStreamReader(getInputStream(), StandardCharsets.UTF_8));
        }
    }
}
