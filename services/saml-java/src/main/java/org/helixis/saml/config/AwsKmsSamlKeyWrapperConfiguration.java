package org.helixis.saml.config;

import java.time.Duration;

import org.helixis.saml.crypto.AwsKmsSamlKeyWrapper;
import org.helixis.saml.crypto.SamlKmsKeyWrapper;
import org.springframework.beans.factory.annotation.Value;
import org.springframework.boot.autoconfigure.condition.ConditionalOnMissingBean;
import org.springframework.boot.autoconfigure.condition.ConditionalOnProperty;
import org.springframework.context.annotation.Bean;
import org.springframework.context.annotation.Configuration;

import software.amazon.awssdk.auth.credentials.DefaultCredentialsProvider;
import software.amazon.awssdk.regions.Region;
import software.amazon.awssdk.services.kms.KmsClient;
import software.amazon.awssdk.http.urlconnection.UrlConnectionHttpClient;

/** Optional AWS KMS adapter. Credentials come only from the AWS default provider chain. */
@Configuration(proxyBeanMethods = false)
@ConditionalOnProperty(
        prefix = "helixis.saml.crypto",
        name = {"enabled", "aws-kms.enabled"},
        havingValue = "true")
@ConditionalOnMissingBean(SamlKmsKeyWrapper.class)
public class AwsKmsSamlKeyWrapperConfiguration {

    @Bean(destroyMethod = "close")
    KmsClient samlAwsKmsClient(
            @Value("${helixis.saml.crypto.aws-kms.region:}") String region) {
        if (region == null || !region.matches("[a-z0-9-]{3,32}")) {
            throw new IllegalStateException("A valid AWS KMS region must be configured");
        }
        return KmsClient.builder()
                .region(Region.of(region))
                .credentialsProvider(DefaultCredentialsProvider.create())
                .httpClientBuilder(UrlConnectionHttpClient.builder())
                .overrideConfiguration(configuration -> configuration
                        .apiCallTimeout(Duration.ofSeconds(5))
                        .apiCallAttemptTimeout(Duration.ofSeconds(3)))
                .build();
    }

    @Bean
    SamlKmsKeyWrapper awsKmsSamlKeyWrapper(
            KmsClient samlAwsKmsClient,
            @Value("${helixis.saml.crypto.aws-kms.key-alias-arn:}") String keyAliasArn,
            @Value("${helixis.saml.crypto.aws-kms.region:}") String region) {
        return new AwsKmsSamlKeyWrapper(samlAwsKmsClient, keyAliasArn, region);
    }
}
