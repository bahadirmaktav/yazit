cmake_minimum_required(VERSION 3.16)
project(controller_test_example VERSION 1.0.0 LANGUAGES CXX)

set(CMAKE_CXX_STANDARD 17)
set(CMAKE_CXX_STANDARD_REQUIRED ON)

if(NOT DEFINED IDL_COMM_DIR)
    set(IDL_COMM_DIR "${CMAKE_CURRENT_SOURCE_DIR}/../comm-lib" CACHE PATH "Path to idl comm-lib root")
endif()

add_subdirectory(${IDL_COMM_DIR} idl-comm-build)

add_library(controller_generated STATIC
    generated/controller/Controller_Robot_Motion.cpp
)
target_include_directories(controller_generated PUBLIC
    ${CMAKE_CURRENT_SOURCE_DIR}/generated/controller
)
target_link_libraries(controller_generated PUBLIC idl-comm)

add_executable(controller_app controller_app.cpp)
target_link_libraries(controller_app PRIVATE controller_generated)
