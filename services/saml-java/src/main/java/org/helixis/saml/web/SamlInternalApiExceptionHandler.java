package org.helixis.saml.web;

import org.springframework.dao.DataAccessException;
import org.springframework.http.HttpStatus;
import org.springframework.http.ResponseEntity;
import org.springframework.http.converter.HttpMessageNotReadableException;
import org.springframework.web.bind.MethodArgumentNotValidException;
import org.springframework.web.bind.annotation.ExceptionHandler;
import org.springframework.web.bind.annotation.RestControllerAdvice;

/** Generic private API errors; never reflects SAML values, codes or identity data. */
@RestControllerAdvice(basePackages = "org.helixis.saml.web")
public class SamlInternalApiExceptionHandler {

    @ExceptionHandler({
            IllegalArgumentException.class,
            MethodArgumentNotValidException.class,
            HttpMessageNotReadableException.class
    })
    ResponseEntity<ErrorResponse> rejectedRequest(Exception ignored) {
        return ResponseEntity.status(HttpStatus.BAD_REQUEST)
                .body(new ErrorResponse("saml_request_rejected"));
    }

    @ExceptionHandler({IllegalStateException.class, DataAccessException.class})
    ResponseEntity<ErrorResponse> unavailable(Exception ignored) {
        return ResponseEntity.status(HttpStatus.SERVICE_UNAVAILABLE)
                .body(new ErrorResponse("saml_service_unavailable"));
    }

    public record ErrorResponse(String error) {}
}
