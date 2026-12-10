#include "Lab/RECircuitLabActor.h"
#include "Core/REScientificBridgeSubsystem.h"
#include "Engine/GameInstance.h"

void ARECircuitLabActor::SolveNetlistDC(const FString& ComponentsJson)
{
    if (auto* GI = GetGameInstance()) if (auto* B = GI->GetSubsystem<UREScientificBridgeSubsystem>())
        B->ExecuteCommandEnvelope(FString::Printf(TEXT("{"schema":"rdbg.ai-command.v1","requestId":"ue_dc","summary":"Circuit DC","commands":[{"id":"dc1","action":"sim.circuitDC","params":{"components":%s}}]}"), *ComponentsJson),
            FREScientificResponseDelegate::CreateLambda([this](bool, const FString& R) { LastSolverOutputJson = R; }));
}
void ARECircuitLabActor::SolveNetlistTransient(const FString& ComponentsJson, float DurationSeconds, float StepSeconds)
{
    if (auto* GI = GetGameInstance()) if (auto* B = GI->GetSubsystem<UREScientificBridgeSubsystem>())
        B->ExecuteCommandEnvelope(FString::Printf(TEXT("{"schema":"rdbg.ai-command.v1","requestId":"ue_tr","summary":"Circuit Transient","commands":[{"id":"tr1","action":"sim.circuitTransient","params":{"components":%s,"durationSeconds":%f,"stepSeconds":%f}}]}"), *ComponentsJson, DurationSeconds, StepSeconds),
            FREScientificResponseDelegate::CreateLambda([this](bool, const FString& R) { LastSolverOutputJson = R; }));
}
