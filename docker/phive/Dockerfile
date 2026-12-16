# Helger phive (Apache-2.0) — Peppol BIS Billing 3.0 UBL validator & ph-ubl21 parser.
# Pins are tracked in docker/images.lock; bumping a version is its own
# reviewed task (AGENTS.md §7, §9), not a drive-by edit here.
FROM maven@sha256:7f8422bd81f19b9035007a75e2f82272b09af64db08848d7d4e93302466e8b6f AS builder

WORKDIR /build
COPY pom.xml .
RUN mvn -B dependency:go-offline
COPY src ./src
RUN mvn -B package -DskipTests

FROM eclipse-temurin@sha256:bce52ea7da1f72e6bf5bec505e63b6eb55ba79ad1226903579f77eab1a80139a

WORKDIR /opt/phive
COPY --from=builder /build/target/phive-cli.jar /opt/phive/phive-cli.jar

WORKDIR /data
ENTRYPOINT ["java", "-jar", "/opt/phive/phive-cli.jar"]
